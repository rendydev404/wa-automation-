// Server SendWia tiruan (REST API v2, menurut dokumentasi 2026-12-18) untuk uji & screenshot CRM: tidak ada jaringan keluar.
import { createHmac } from "node:crypto";
import http from "node:http";

export async function mulaiSendwia() {
  const st = {
    akun: [
      { object: "account", id: "acc_resmi", name: "ChatGerCep CRM", phone_number: "+62 811-0000-1234", gateway: "official", status: "connected", waba_mode: "managed" },
      { object: "account", id: "acc_qr", name: "Nomor QR", phone_number: "628990001111", gateway: "unofficial", status: "connected", waba_mode: null },
    ],
    templat: [],
    webhook: [],
    kiriman: [],
    permintaan: [],
    saldo: 75000,
    harga: 666,
    /** null = normal; { status, code, message } = galat untuk POST /messages berikutnya; "putus" = koneksi diputus. */
    galatKirim: null,
    /** Alasan preflight, mis. { code: "device_disconnected", message } (jawaban asli SendWia 2026-12-18). */
    tolakPeriksa: null,
    /** Template dengan meta_name yang memuat teks ini ditolak filter konten SendWia (jawaban asli 2026-12-19). */
    tolakTemplat: null,
    /** true = GET /templates/{id} gagal. */
    galatDetail: false,
    /** Dijalankan sebelum jawaban kirim dikembalikan (webhook yang mendahului jawaban). */
    sebelumJawab: null,
  };
  const idem = new Map();
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const b of req) body += b;
    const u = new URL(req.url, "http://x");
    const j = body && req.headers["content-type"]?.includes("json") ? JSON.parse(body) : null;
    st.permintaan.push({ metode: req.method, jalur: u.pathname, j, idem: req.headers["idempotency-key"] });
    const jawab = (kode, isi) => {
      res.writeHead(kode, { "Content-Type": "application/json" });
      res.end(JSON.stringify(isi));
    };
    const galat = (kode, code, message) => jawab(kode, { error: { code, message, retriable: false } });
    if (!/^Bearer swk_live_benar/.test(req.headers.authorization ?? "")) return galat(401, "unauthorized", "kunci salah");
    const p = u.pathname.replace("/api/v2", "");
    if (p === "/me") return jawab(200, { data: { livemode: true } });
    if (p === "/accounts") return jawab(200, { data: st.akun });
    if (p === "/balance") return jawab(200, { data: { amount: st.saldo, spendable: st.saldo } });
    if (p === "/webhooks" && req.method === "POST") {
      const w = { id: `wbs_${st.webhook.length + 1}`, rahasia: `whsec_${st.webhook.length + 1}`, ...j };
      st.webhook.push(w);
      return jawab(200, { data: { id: w.id, initial_secret: w.rahasia } });
    }
    if (p.startsWith("/webhooks/") && req.method === "DELETE") {
      st.webhook = st.webhook.map((w) => (w.id === p.split("/")[2] ? { ...w, dihapus: true } : w));
      return jawab(200, { data: {} });
    }
    if (p === "/media") return jawab(200, { data: { url: "https://media.sendwia.com/unggahan.jpg", id: 1 } });
    if (p === "/templates" && req.method === "GET") return jawab(200, { data: { object: "list", data: st.templat } });
    if (p === "/templates") {
      if (st.tolakTemplat && j.meta_name.includes(st.tolakTemplat))
        return galat(403, "content_blocked", "Template tidak disimpan: isinya melanggar Syarat & Ketentuan SendWia poin 4 (Kebijakan Penggunaan Wajar), yang melarang promosi judi, penipuan, phishing, serta penagihan utang/pinjaman.");
      const t = { id: 40 + st.templat.length, gateway: "official", name: j.name, meta_name: j.meta_name, status: "PENDING", category: j.category, rejection_reason: null };
      st.templat.push(t);
      return jawab(200, { data: t });
    }
    const satu = /^\/templates\/(\d+)$/.exec(p);
    if (satu && req.method === "GET") {
      const t = st.templat.find((x) => x.id === Number(satu[1]));
      if (st.galatDetail || !t) return galat(404, "template_not_found", "x");
      // statusMeta = keputusan Meta yang belum sampai ke catatan SendWia.
      if (u.searchParams.get("refresh") === "true" && t.statusMeta) {
        t.status = t.statusMeta;
        delete t.statusMeta;
      }
      return jawab(200, { data: t });
    }
    const ulang = /^\/templates\/(\d+)\/submit$/.exec(p);
    if (ulang) {
      const t = st.templat.find((x) => x.id === Number(ulang[1]));
      t.status = "PENDING";
      t.rejection_reason = null;
      return jawab(200, { data: { id: t.id, status: t.status, rejection_reason: null } });
    }
    const templat = () => st.templat.find((x) => x.id === j.template_id);
    if (p === "/messages/preflight") {
      const ok = templat()?.status === "APPROVED" && !st.tolakPeriksa;
      return jawab(200, {
        data: {
          object: "preflight",
          sendable: ok,
          reasons: ok ? [] : [st.tolakPeriksa ?? { code: "template_pending", message: "Template masih menunggu persetujuan Meta." }],
          price: { total: st.harga, currency: "IDR" },
          balance: { current: st.saldo },
        },
      });
    }
    if (p === "/messages" && req.method === "POST") {
      if (st.galatKirim === "putus") return req.socket.destroy();
      if (st.galatKirim) return galat(st.galatKirim.status, st.galatKirim.code, st.galatKirim.message);
      const k = req.headers["idempotency-key"];
      if (idem.has(k)) return jawab(200, idem.get(k));
      const biaya = j.type === "template" ? st.harga : 0;
      if (j.max_charge_idr < biaya) return galat(422, "max_charge_exceeded", "Biaya melebihi pagar anggaran.");
      st.saldo -= biaya;
      st.kiriman.push(j);
      const isi = { data: { id: `msg_${st.kiriman.length}`, status: "sent", message_id: `wamid.${st.kiriman.length}`, charge: { total: biaya } } };
      idem.set(k, isi);
      await st.sebelumJawab?.(isi.data.message_id);
      return jawab(200, isi);
    }
    return galat(404, "not_found", p);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { st, url: `http://127.0.0.1:${server.address().port}`, tutup: () => server.close() };
}

/** Body + tanda tangan webhook seperti yang dikirim SendWia. */
export function eventSendwia(rahasia, type, data, t = Math.floor(Date.now() / 1000)) {
  const body = JSON.stringify({ id: `evt_${Math.random()}`, type, created_at: new Date(t * 1000).toISOString(), data });
  return { body, tanda: `t=${t},v1=${createHmac("sha256", rahasia).update(`${t}.${body}`).digest("hex")}` };
}

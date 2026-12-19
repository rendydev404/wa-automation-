// Uji WhatsApp resmi CRM lewat SendWia (src/lib/crm-wa.ts, sendwia.ts, crm-wa-def.ts) dengan server SendWia tiruan:
// sambungan, template, pengaman kirim (jeda, batas, klik dobel, harga), webhook (tanda tangan, dobel, urutan), jendela 24 jam,
// jawaban AI lewat jembatan (Hermes tiruan), dan sapaan otomatis (crm-wa-otomatis.ts).
// Pakai: node --import ./uji/loader.mjs uji/uji-crm-wa.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";
import { eventSendwia, mulaiSendwia } from "./sendwia-tiruan.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-crm-wa");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
const { st, url, tutup } = await mulaiSendwia();
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "kosong");
process.env.AUTH_SECRET = "s".repeat(48);
process.env.SENDWIA_API_URL = url;
process.env.APP_URL = "https://uji.test";
process.env.WA_SKALA_WAKTU = "0.02";
process.env.ML_PELUANG_AUDIT = "0";
const hermes = [];
const srvAi = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    if (req.url.endsWith("/models")) return res.end("{}");
    const j = JSON.parse(b);
    hermes.push({ sistem: j.messages[0].content, pesan: JSON.stringify(j.messages[1].content) });
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: "Siap kak, paketnya bisa dibayar lewat GoPay.\n<nilai>prospek</nilai><minat>hangat</minat>" } }] }));
  });
});
await new Promise((r) => srvAi.listen(0, "127.0.0.1", r));
process.env.HERMES_API_URL = `http://127.0.0.1:${srvAi.address().port}`;
process.env.HERMES_API_KEY = "uji";
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db, sekarang, getSetting } = await lib("src/lib/db.ts");
const W = await lib("src/lib/crm-wa.ts");
const D = await lib("src/lib/crm-wa-def.ts");
const C = await lib("src/lib/crm.ts");
const { KEADAAN_CRM } = await lib("src/lib/crm-def.ts");
const P = await lib("src/lib/pengguna.ts");
const O = await lib("src/lib/crm-wa-otomatis.ts");
const B = await lib("src/lib/bridge.ts");
const N = await lib("src/lib/numbers.ts");
const { infoSesi } = await lib("src/lib/wa.ts");
const sql = await db();

let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};
const KINI = sekarang();
const JAM = 3600;
const akun = (email, nama, peran = "user") => P.buatAkun({ email, nama, password: "rahasia-uji-01", peran });
const admin = await akun("admin@uji.id", "Rendy", "admin");
const staf2 = await akun("staf@uji.id", "Sari", "admin");
let urut = 0;
const calon = async (nama, wa) => {
  const u = await akun(`${nama.toLowerCase()}@uji.id`, nama);
  if (wa) await sql`INSERT INTO numbers(sesi, label, created_at, user_id, wa_id) VALUES (${`s-${urut++}`}, 'Toko', ${KINI}, ${u.id}, ${wa})`;
  return u;
};
const budi = await calon("Budi", "6281200000001");
const citra = await calon("Citra", "6281200000002");
const dodi = await calon("Dodi", "6281200000003");
const eka = await calon("Eka", "6281200000004");
const tanpa = await calon("Fani", null);
const token = () => crypto.randomUUID();
const kirim = async (siapa, u, kunci = token(), harga = 666) => W.kirimTemplat(siapa, u.id, harga, kunci, (await W.pratinjauTemplat(u.id)).isi);
const hubungi = async (u) => (await sql`SELECT COUNT(*)::int AS n FROM crm_hubungi WHERE user_id = ${u.id}`)[0].n;

await cek("template: variabel tidak di awal/akhir, jumlah contoh & nilai cocok, batas Meta", () => {
  for (const k of KEADAAN_CRM) {
    const t = D.TEMPLAT_CRM[k];
    const n = new Set(t.isi.match(/\{\{var\d+\}\}/g)).size;
    assert.equal(t.variabel.length, n, k);
    const nilai = t.nilai({ keadaan: k, nama: "", paket: null, sampai: null, tagihanPada: null, daftarPada: KINI, nomorBot: null }, KINI);
    assert.equal(nilai.length, n, k);
    assert.ok(nilai.every((v) => v && !/[\n\t]| {4}/.test(v)), k);
    assert.ok(!/^\{\{|\}\}$/.test(t.isi.trim()), k);
    // Meta menolak variabel bersebelahan dan template yang terlalu banyak variabel dibanding katanya.
    assert.ok(!/\}\}\s*\{\{/.test(t.isi), k);
    assert.ok(t.isi.replace(/\{\{var\d+\}\}/g, "").match(/[\p{L}\d-]+/gu).length >= n * 5, k);
    assert.ok(D.contohTemplat(t).every((c) => c.length <= 120 && !c.includes("{{")), k);
    assert.equal(D.potongTemplat(t).map((p) => p.teks).join(""), D.isiTemplat(t, D.contohTemplat(t)), k);
    assert.equal(D.potongTemplat(t).filter((p) => p.label).length, n, k);
    assert.ok(t.isi.length <= 1024 && /^[a-z0-9_]+$/.test(t.metaNama), k);
    assert.ok(!D.isiTemplat(t, nilai).includes("{{"), k);
    assert.equal(D.kodeDariMeta(t.metaNama), k);
  }
  assert.ok(D.FOOTER_TEMPLAT.length <= 60);
  // Istilah utang di nama maupun isi membuat SendWia menolak template (ToS poin 4).
  for (const t of Object.values(D.TEMPLAT_SEMUA)) assert.doesNotMatch(`${t.nama} ${t.metaNama.replaceAll("_", " ")} ${t.isi} ${D.contohTemplat(t).join(" ")}`, /gagal bayar|utang|tunggak|cicil|pinjam|jatuh tempo/i, t.metaNama);
  assert.equal(new Set(Object.values(D.TEMPLAT_SEMUA).map((t) => t.metaNama)).size, 12);
});

await cek("template dinamis: layanan, masalah & keadaan mengikuti data akun di database", async () => {
  const HARI = 86400;
  const [pk] = await sql`SELECT id FROM paket ORDER BY id LIMIT 1`;
  const isi = async (u) => {
    const b = await C.satuCrm(u.id);
    const t = D.TEMPLAT_CRM[b.keadaan];
    return D.isiTemplat(t, t.nilai(b, KINI));
  };
  const tagih = (u, nama, jumlah, status, kanal, gateway = "midtrans") =>
    sql`INSERT INTO transaksi(order_id, user_id, paket_id, nama_paket, jumlah, status, kanal, gateway, dibuat) VALUES (${`WA-${u.id}-d${urut++}`}, ${u.id}, ${pk.id}, ${nama}, ${jumlah}, ${status}, ${kanal}, ${gateway}, ${KINI - 60 + urut})`;
  const u = await calon("Dina", null);
  assert.match(await isi(u), /^Halo Dina, .*nomor WhatsApp belum ditambahkan di dasbor, jadi AI/s);
  await sql`INSERT INTO numbers(sesi, label, created_at, user_id) VALUES ('s-dina', 'Toko', ${KINI}, ${u.id})`;
  assert.match(await isi(u), /Kami lihat QR WhatsApp di dasbor belum di-scan, jadi AI/);
  await sql`UPDATE numbers SET wa_id = '6281200000099' WHERE sesi = 's-dina'`;
  assert.match(await isi(u), /WhatsApp Anda sedang terputus sehingga AI belum bisa membalas/);
  await sql`UPDATE users SET kuota_habis_diberitahu = ${KINI} WHERE id = ${u.id}`;
  const habis = await isi(u);
  if ((await C.satuCrm(u.id)).keadaan === "trial_habis") assert.match(habis, /karena kuota balasan AI gratisnya sudah terpakai semua, jadi AI di nomor \+6281200000099 berhenti/);
  await tagih(u, "Starter", 99000, "kedaluwarsa", "qris");
  assert.match(await isi(u), /Pesanan paket Starter Rp99\.000 tanggal .* belum selesai karena sesi pembayaran lewat QRIS sudah berakhir\./);
  await tagih(u, "Bisnis", 249000, "gagal", "mandiri", "ipaymu");
  assert.match(await isi(u), /Pesanan paket Bisnis Rp249\.000 .* karena transaksi lewat Mandiri Virtual Account gagal diproses\./);
  await tagih(u, "Bisnis", 249000, "gagal", null);
  assert.match(await isi(u), /karena transaksi gagal diproses\./);
  await tagih(u, "Bisnis", 249000, "lunas", "qris");
  await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${u.id}, 'Bisnis', ${KINI - 27 * HARI}, ${KINI + 3 * HARI}, 1, 1000, 'midtrans')`;
  assert.match(await isi(u), /Masa aktif paket Bisnis akan berakhir pada .* \(3 hari lagi\)\. Supaya AI di nomor \+6281200000099 tetap/);
  await sql`UPDATE langganan SET sampai = ${KINI - HARI} WHERE user_id = ${u.id}`;
  assert.match(await isi(u), /Masa aktif paket Bisnis sudah berakhir sejak /);
  // Tidak ikut antrean uji-uji berikutnya.
  await sql`UPDATE users SET status = 'diblokir' WHERE id = ${u.id}`;
});

await cek("sambungkan: key salah ditolak, Unofficial & Pembayaran Mandiri tidak dipakai, webhook terpasang, key terenkripsi", async () => {
  assert.equal(await W.resmiTersambung(), false);
  await assert.rejects(W.sambungkan("bukan-key"), /swk_/);
  await assert.rejects(W.sambungkan("swk_live_salah1234"), /ditolak/);
  const asli = st.akun;
  st.akun = asli.slice(1);
  await assert.rejects(W.sambungkan("swk_live_benar1234"), /Belum ada nomor Official/);
  st.akun = [{ ...asli[0], waba_mode: "self" }];
  await assert.rejects(W.sambungkan("swk_live_benar1234"), /Pembayaran Mandiri/);
  st.akun = [asli[0], { ...asli[0], id: "acc_lain" }];
  assert.equal((await W.sambungkan("swk_live_benar1234")).pilihan.length, 2);
  assert.equal(await W.resmiTersambung(), false);
  st.akun = asli;
  assert.equal((await W.sambungkan("swk_live_benar1234")).nomor, "6281100001234");
  const w = st.webhook.at(-1);
  assert.deepEqual(w.account_ids, ["acc_resmi"]);
  assert.match(w.url, /^https:\/\/uji\.test\/api\/wa\/sendwia\/[\w-]{32}$/);
  assert.ok(!(await getSetting("crm_wa_kredensial")).includes("benar1234"));
  const s = await W.statusCrmWa();
  assert.deepEqual([s.terhubung, s.saldo, s.key], [true, 75000, "••••1234"]);
});

await cek("template: belum diajukan -> ajukan 12 -> menunggu -> disetujui; ajukan lagi tidak dobel; ditolak diajukan ulang", async () => {
  assert.match((await W.pratinjauTemplat(budi.id)).alasan, /belum diajukan/);
  // Sisa template versi lama di setelan tidak dipakai untuk mengirim isi versi baru.
  const { setSetting } = await lib("src/lib/db.ts");
  await setSetting("crm_wa_templat", JSON.stringify({ trial: { id: 9, status: "APPROVED", kategori: null, alasan: null } }));
  assert.deepEqual(await W.petaTemplat(), {});
  st.tolakTemplat = "pesanan_belum_selesai";
  const sebagian = await W.ajukanTemplat();
  assert.equal(sebagian.diajukan, 11);
  assert.match(sebagian.gagal.join(), /^CRM pesanan belum selesai v1: SendWia: Template tidak disimpan/);
  assert.deepEqual([(await W.petaTemplat()).belum_bayar.status, (await W.petaTemplat()).gagal_bayar], ["PENDING", undefined], "yang lolos tetap tersimpan");
  st.tolakTemplat = null;
  assert.deepEqual(await W.ajukanTemplat(), { diajukan: 1, gagal: [] });
  assert.deepEqual(await W.ajukanTemplat(), { diajukan: 0, gagal: [] });
  const p = await W.pratinjauTemplat(budi.id);
  assert.deepEqual([p.boleh, p.alasan], [false, "Template masih menunggu persetujuan Meta."]);
  st.templat[0].status = "REJECTED";
  assert.equal((await W.ajukanTemplat()).diajukan, 1);
  assert.equal(st.templat.length, 12);
  for (const t of st.templat) t.status = "APPROVED";
  assert.equal((await W.sinkronTemplat()).trial.status, "APPROVED");
});

await cek("status template ditarik dari Meta: daftar SendWia yang terlambat tidak menahan pengiriman", async () => {
  const detail = () => st.permintaan.filter((r) => r.metode === "GET" && /\/templates\/\d+$/.test(r.jalur)).length;
  const t = st.templat.find((x) => x.meta_name === D.TEMPLAT_CRM.trial.metaNama);
  const lain = st.templat.find((x) => x.meta_name === D.TEMPLAT_CRM.paket_habis.metaNama);
  const mundur = async () => {
    t.status = "PENDING";
    await W.sinkronTemplat();
    globalThis.__crmWa.cekTemplatPada = 0;
  };
  let n = detail();
  await W.sinkronTemplat();
  assert.equal(detail(), n, "semua disetujui: tidak ada permintaan tambahan");

  // Tombol Perbarui status.
  Object.assign(t, { status: "PENDING", statusMeta: "APPROVED" });
  n = detail();
  assert.equal((await W.sinkronTemplat()).trial.status, "APPROVED");
  assert.equal(detail(), n + 1, "hanya yang menunggu yang ditanyakan");

  // Berkala, dengan jeda.
  await mundur();
  assert.equal((await W.petaTemplat()).trial.status, "PENDING");
  Object.assign(t, { statusMeta: "REJECTED", rejection_reason: "Isi promosi" });
  assert.equal(await W.segarkanTemplatMenunggu(), true);
  assert.deepEqual([(await W.petaTemplat()).trial.status, (await W.petaTemplat()).trial.alasan], ["REJECTED", "Isi promosi"]);
  assert.equal((await W.petaTemplat()).paket_habis.id, lain.id, "template lain tidak hilang");
  n = detail();
  assert.equal(await W.segarkanTemplatMenunggu(), false);
  assert.equal(detail(), n, "belum 10 menit: tidak bertanya lagi");

  // SendWia gagal menjawab: status lama tetap.
  t.rejection_reason = null;
  await mundur();
  st.galatDetail = true;
  assert.equal(await W.segarkanTemplatMenunggu(), false);
  assert.equal((await W.sinkronTemplat()).trial.status, "PENDING");
  st.galatDetail = false;
  t.status = "APPROVED";
  assert.equal((await W.sinkronTemplat()).trial.status, "APPROVED");
});

let chatBudi;
await cek("kirim: pratinjau = yang terkirim, harga jadi pagar biaya, tercatat dihubungi", async () => {
  const p = await W.pratinjauTemplat(budi.id);
  assert.deepEqual([p.boleh, p.harga, p.saldo, p.telepon], [true, 666, 75000, "6281200000001"]);
  assert.match(p.isi, /^Halo Budi, kami dari tim ChatGerCep/);
  assert.equal(st.kiriman.length, 0, "pratinjau tidak mengirim");
  chatBudi = (await kirim(admin, budi)).chatId;
  const k = st.kiriman.at(-1);
  assert.deepEqual([k.from, k.to, k.type, k.max_charge_idr], ["acc_resmi", "6281200000001", "template", 666]);
  assert.equal(k.components[0].parameters[0].text, "Budi");
  const d = await W.dataInbox(chatBudi);
  assert.deepEqual([d.pesan.length, d.pesan[0].status, d.pesan[0].biaya, d.pesan[0].oleh], [1, "terkirim", 666, "Rendy"]);
  assert.ok((await C.satuCrm(budi.id)).hubungiPada >= KINI);
});

await cek("pengaman: jeda 3 hari, tanpa nomor, isi berubah, harga naik, batas harian", async () => {
  await assert.rejects(kirim(staf2, budi), /baru dihubungi/);
  await assert.rejects(W.pratinjauTemplat(tanpa.id), /belum punya nomor/);
  await assert.rejects(W.kirimTemplat(admin, citra.id, 666, token(), "isi lama"), /baru berubah/);
  await assert.rejects(W.kirimTemplat(admin, citra.id, 666, "x", "isi"), /tidak valid/);
  const n = st.kiriman.length;
  st.harga = 900;
  await assert.rejects(kirim(admin, citra, token(), 666), /pagar anggaran/);
  st.harga = 666;
  assert.equal(st.kiriman.length, n);
  assert.equal(await hubungi(citra), 0, "ditolak SendWia = jeda & kuota dikembalikan");
  await C.simpanBatasPertama(1);
  await assert.rejects(kirim(admin, citra), /Batas chat pertama/);
  await C.simpanBatasPertama(20);
});

await cek("klik dobel & dua staf bersamaan = satu pesan", async () => {
  const n = st.kiriman.length;
  const k = token();
  const isi = (await W.pratinjauTemplat(citra.id)).isi;
  await Promise.all([W.kirimTemplat(admin, citra.id, 666, k, isi), W.kirimTemplat(admin, citra.id, 666, k, isi)]);
  assert.equal(st.kiriman.length, n + 1);
  const r = await Promise.allSettled([kirim(admin, dodi), kirim(staf2, dodi)]);
  assert.deepEqual(r.map((x) => x.status).sort(), ["fulfilled", "rejected"]);
  assert.equal(st.kiriman.length, n + 2);
});

await cek("SendWia tidak menjawab: dicoba ulang dengan kunci sama, lalu ditandai belum pasti & akun tetap terkunci", async () => {
  st.galatKirim = "putus";
  const awal = st.permintaan.length;
  await assert.rejects(kirim(admin, eka), /Belum pasti terkirim/);
  const coba = st.permintaan.slice(awal).filter((p) => p.jalur === "/api/v2/messages");
  assert.equal(coba.length, 2);
  assert.ok(coba[0].idem && coba[0].idem === coba[1].idem);
  assert.equal(await hubungi(eka), 1);
  st.galatKirim = null;
});

const w = () => st.webhook.filter((x) => !x.dihapus).at(-1);
const jalurKunci = () => w().url.split("/").pop();
const tembak = (type, data, t) => {
  const e = eventSendwia(w().rahasia, type, data, t);
  return W.terimaWebhookCrm(jalurKunci(), e.body, e.tanda);
};
const masuk = (id, teks, lain = {}) => tembak("message.received", { account_id: "acc_resmi", from: "6281200000001", contact_name: "Budi WA", message_id: id, type: "text", text: teks, received_at: new Date().toISOString(), ...lain });

await cek("webhook: kunci/tanda tangan salah & kedaluwarsa ditolak", async () => {
  const e = eventSendwia(w().rahasia, "message.received", { account_id: "acc_resmi" });
  assert.equal(await W.terimaWebhookCrm("salah", e.body, e.tanda), 404);
  assert.equal(await W.terimaWebhookCrm(jalurKunci(), e.body, null), 401);
  assert.equal(await W.terimaWebhookCrm(jalurKunci(), `${e.body} `, e.tanda), 401);
  assert.equal(await masuk("lama", "x").then(() => tembak("message.received", {}, KINI - 4 * 86400)), 401);
  await sql`DELETE FROM crm_wa_pesan WHERE wa_id = 'lama'`;
  await sql`UPDATE crm_wa_chat SET belum = 0, masuk_pada = NULL WHERE id = ${chatBudi}`;
});

await cek("balas sebelum pelanggan chat / lewat 24 jam ditolak tanpa menghubungi SendWia", async () => {
  const n = st.permintaan.length;
  await assert.rejects(W.balasChat(admin, chatBudi, "halo", token()), /24 jam/);
  await sql`UPDATE crm_wa_chat SET masuk_pada = ${KINI - 24 * JAM - 5} WHERE id = ${chatBudi}`;
  await assert.rejects(W.balasChat(admin, chatBudi, "halo", token()), /24 jam/);
  assert.equal(st.permintaan.length, n);
});

await cek("pesan masuk: masuk ke chat yang sama, dobel dibuang, nomor lain & grup diabaikan, notifikasi sekali", async () => {
  const v = W.versiInbox();
  assert.equal(await masuk("m1", "Halo, gimana cara bayarnya?"), 200);
  assert.notEqual(W.versiInbox(), v);
  await masuk("m1", "Halo, gimana cara bayarnya?");
  await masuk("m2", "dari nomor QR", { account_id: "acc_qr" });
  await masuk("m3", "dari grup", { chat_type: "group" });
  await masuk("m4", "", { type: "image", media_url: "https://jahat.test/a.jpg" });
  await masuk("m5", "bukti", { type: "image", media_url: "https://media.sendwia.com/b.jpg" });
  const d = await W.dataInbox(chatBudi);
  assert.deepEqual(d.pesan.filter((p) => p.masuk).map((p) => [p.teks, p.mediaUrl]), [["Halo, gimana cara bayarnya?", null], ["", null], ["bukti", "https://media.sendwia.com/b.jpg"]]);
  assert.deepEqual([d.buka.belum, d.buka.nama, d.buka.userId, d.buka.terakhirMasuk], [3, "Budi", budi.id, true]);
  assert.equal(await W.jumlahBelumInbox(), 1);
  await new Promise((r) => setTimeout(r, 200));
  const [{ n }] = await sql`SELECT COUNT(*)::int AS n FROM notifikasi WHERE jenis = 'admin_crm' AND user_id = ${admin.id}`;
  assert.equal(n, 1);
  await masuk("n1", "halo", { from: "6281200000004", contact_name: "nama di WA" });
  await masuk("n2", "halo", { from: "6281299999999", contact_name: "Orang Baru" });
  const semua = (await W.dataInbox(null)).chat;
  const lihat = (t) => semua.filter((c) => c.telepon === t).map((c) => [c.nama, c.userId])[0];
  assert.deepEqual(lihat("6281299999999"), ["Orang Baru", null]);
  assert.deepEqual(lihat("6281200000004"), ["Eka", eka.id]);
  await sql`UPDATE crm_wa_chat SET belum = 0 WHERE id <> ${chatBudi}`;
  await W.tandaiDibaca(chatBudi);
  assert.equal(await W.jumlahBelumInbox(), 0);
});

await cek("pesan masuk terlambat: jendela 24 jam dihitung dari waktu aslinya", async () => {
  await masuk("t1", "kemarin lusa", { from: "6281200000002", received_at: new Date((KINI - 30 * JAM) * 1000).toISOString() });
  const c = (await W.dataInbox(null)).chat.find((x) => x.telepon === "6281200000002");
  assert.equal(D.jendelaBuka(c.masukPada, KINI), false);
  assert.equal(c.terakhirMasuk, false, "tidak menimpa pesan yang lebih baru");
});

await cek("balas dalam 24 jam + status: webhook mendahului jawaban, tidak mundur, tidak dobel", async () => {
  st.sebelumJawab = async (id) => void (await tembak("message.status", { account_id: "acc_resmi", message_id: id, status: "delivered" }));
  const k = token();
  await W.balasChat(staf2, chatBudi, "  Bisa lewat QRIS ya  ", k);
  await W.balasChat(staf2, chatBudi, "  Bisa lewat QRIS ya  ", k);
  st.sebelumJawab = null;
  const kirimTeks = st.kiriman.filter((x) => x.type === "text");
  assert.deepEqual(kirimTeks.map((x) => [x.text.body, x.to]), [["Bisa lewat QRIS ya", "6281200000001"]]);
  const akhir = async () => (await W.dataInbox(chatBudi)).pesan.at(-1);
  assert.equal((await akhir()).status, "sampai");
  const id = `wamid.${st.kiriman.length}`;
  const status = (s, lain) => tembak("message.status", { account_id: "acc_resmi", message_id: id, status: s, ...lain });
  await status("read");
  await status("delivered");
  await status("failed", { error: { message: "x" } });
  assert.equal((await akhir()).status, "dibaca");
});

await cek("chat dari HP ikut tercatat; STOP mengunci balasan & template", async () => {
  await tembak("message.sent_from_phone", { account_id: "acc_resmi", to: "6281200000001", message_id: "hp1", type: "text", text: "dari HP" });
  assert.deepEqual([(await W.dataInbox(chatBudi)).pesan.at(-1).teks, (await W.dataInbox(chatBudi)).buka.terakhirMasuk], ["dari HP", false]);
  await tembak("contact.opted_out", { phone: "6281200000001", keyword: "stop" });
  await assert.rejects(W.balasChat(admin, chatBudi, "halo", token()), /STOP/);
  await sql`DELETE FROM crm_hubungi WHERE user_id = ${budi.id}`;
  await assert.rejects(kirim(admin, budi), /STOP/);
  assert.equal(await hubungi(budi), 0);
  await tembak("contact.opted_in", { phone: "6281200000001" });
  await W.balasChat(admin, chatBudi, "halo lagi", token());
});

// ---------- Jawaban AI ----------
const tunggu = async (fn, apa) => {
  for (let i = 0; i < 300; i++) {
    if (await fn()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`habis waktu: ${apa}`);
};
const diam = () => new Promise((r) => setTimeout(r, 400));
let resmi;
await cek("AI: nomor resmi terdaftar dengan otak nomor CS, tanpa pemilik; tanpa nomor CS = AI diam", async () => {
  assert.equal(hermes.length, 0, "belum ada otak: semua pesan di atas tidak dijawab AI");
  assert.deepEqual(await W.statusAiCrm(), { otak: null, pindah: true });
  await W.setPindah(false); // pilihan "AI menjawab di nomor resmi" diuji dulu
  const pemilikCs = await akun("cs@uji.id", "CS");
  const cs = await N.tambahNomor("GercepBot", pemilikCs.id);
  await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${pemilikCs.id}, 'Pro', ${KINI - 60}, ${KINI + 30 * 86400}, 1, 1000, 'midtrans')`;
  await sql`UPDATE numbers SET wa_id = '6281777777777' WHERE id = ${cs.id}`;
  const { tambahDokumen } = await lib("src/lib/knowledge.ts");
  await tambahDokumen({ numberId: cs.id, judul: "Data ChatGerCep", sumber: "teks", teks: "Paket Starter ChatGerCep bisa dibayar lewat GoPay dan QRIS. KODE-PENGETAHUAN-CS." });
  const F = await lib("src/lib/followup.ts");
  await F.simpanPengaturanFollowup({ ...(await F.pengaturanFollowup()), nomorId: cs.id });
  await W.mulaiCrmWa();
  resmi = (await N.semuaNomor()).find((n) => n.wa_id === "6281100001234");
  assert.deepEqual([resmi.user_id, resmi.jalur, resmi.otak_dari, resmi.jeda_detik], [null, "resmi", cs.id, 1800]);
  assert.equal((await W.statusAiCrm()).otak, "GercepBot");
  assert.equal(infoSesi(resmi.sesi).status, "WORKING");
});

const aiTerakhir = async (id) => (await W.dataInbox(id)).pesan.filter((p) => p.otomatis && p.jenis !== "template").at(-1);
await cek("AI: balasan dijawab lewat SendWia dengan pengetahuan CS + konteks akun, tercatat sebagai AI", async () => {
  const n = st.kiriman.length;
  await masuk("ai1", "Bisa bayar pakai apa?", { from: "6281200000003" });
  await tunggu(() => st.kiriman.length > n, "jawaban AI");
  const k = st.kiriman.at(-1);
  assert.deepEqual([k.type, k.to, k.text.body, k.max_charge_idr, k.context.message_id], ["text", "6281200000003", "Siap kak, paketnya bisa dibayar lewat GoPay.", 700, "ai1"]);
  const h = hermes.at(-1);
  assert.match(h.sistem, /KODE-PENGETAHUAN-CS/);
  assert.match(h.sistem, /pemilik akun ChatGerCep "Dodi"/);
  assert.match(h.pesan, /Bisa bayar pakai apa/);
  const c = (await W.dataInbox(null)).chat.find((x) => x.telepon === "6281200000003");
  await tunggu(async () => (await aiTerakhir(c.id))?.status === "terkirim", "status AI");
  assert.deepEqual([(await aiTerakhir(c.id)).oleh, c.belum], [null, 1], "tetap terhitung belum dilihat staf");
  const [histori] = await sql`SELECT bot_n, masuk_n FROM percakapan WHERE number_id = ${resmi.id} AND telepon = '6281200000003'`;
  assert.ok(histori.masuk_n >= 1 && histori.bot_n >= 1);
});

await cek("AI: staf membalas dari Inbox = AI diam di chat itu; \"stop\" tidak dijawab", async () => {
  const c = (await W.dataInbox(null)).chat.find((x) => x.telepon === "6281200000003");
  await W.balasChat(admin, c.id, "Saya bantu ya kak", token());
  let n = hermes.length;
  await masuk("ai2", "oke makasih, paketnya yang mana?", { from: "6281200000003" });
  await diam();
  assert.equal(hermes.length, n, "chat sedang dipegang staf");
  await masuk("ai3", "STOP", { from: "6281200000004" });
  await diam();
  assert.equal(hermes.length, n);
  assert.equal((await W.dataInbox(null)).chat.find((x) => x.telepon === "6281200000004").berhenti, true);
});

await cek("AI: template ke nomor pelanggan yang dipasangi bot tidak dibalas bot itu (tidak saling membalas)", async () => {
  const bot = (await N.semuaNomor()).find((x) => x.wa_id === "6281200000002");
  const { tambahDokumen } = await lib("src/lib/knowledge.ts");
  await tambahDokumen({ numberId: bot.id, judul: "Toko", sumber: "teks", teks: "Toko kue, buka jam 8." });
  const n = hermes.length;
  const alamat = "6281100001234@s.whatsapp.net";
  await B.tanganiEvent({ jenis: "pesan", sesi: bot.sesi, id: "loop1", chat: alamat, alamat, dariSaya: false, teks: "Halo Citra, kami dari tim ChatGerCep.", lampiran: false, waktu: sekarang(), telepon: "6281100001234" });
  await diam();
  assert.equal(hermes.length, n);
});

await cek("cara B: balasan dijawab satu tautan ke nomor CS berisi pertanyaan + kode akun, tanpa AI di nomor resmi", async () => {
  await W.setPindah(true);
  assert.deepEqual(await W.statusAiCrm(), { otak: "GercepBot", pindah: true });
  const ai = hermes.length;
  const n = st.kiriman.length;
  await masuk("hm1", "paket apa yang\ncocok?", { from: "6281200000002" });
  await tunggu(() => st.kiriman.length > n, "pesan pemindahan");
  const isi = st.kiriman.at(-1).text.body;
  const tautan = new URL(/https:\S+/.exec(isi)[0]);
  assert.equal(tautan.pathname, "/6281777777777");
  const teks = tautan.searchParams.get("text");
  assert.match(teks, new RegExp(`^paket apa yang cocok\\? \\(Kode akun: ${citra.id}-[0-9a-f]{4}\\)$`));
  await masuk("hm2", "oke", { from: "6281200000002" });
  await diam();
  assert.deepEqual([st.kiriman.length, hermes.length], [n + 1, ai], "satu tautan saja, tanpa AI");
  // Pelanggan menekan tautannya: GercepBot (Baileys) menjawab dan tahu ini akun siapa.
  const cs = (await N.semuaNomor()).find((x) => x.wa_id === "6281777777777");
  const F = await lib("src/lib/followup.ts");
  F.mulaiFollowup();
  await F.nomorCsChatGercep();
  const alamat = "6281200000002@s.whatsapp.net";
  await B.tanganiEvent({ jenis: "pesan", sesi: cs.sesi, id: "cs1", chat: alamat, alamat, dariSaya: false, teks, lampiran: false, waktu: sekarang(), telepon: "6281200000002" });
  await tunggu(() => hermes.length > ai, "AI GercepBot");
  assert.match(hermes.at(-1).sistem, /pemilik akun ChatGerCep "Citra"/);
  assert.match(hermes.at(-1).pesan, /paket apa yang cocok/);
  assert.equal(st.kiriman.length, n + 1, "jawaban GercepBot tidak lewat nomor resmi (tanpa biaya)");
});

await cek("cara B: staf sedang memegang chat = tidak disela tautan", async () => {
  const c = (await W.dataInbox(null)).chat.find((x) => x.telepon === "6281200000003");
  await W.balasChat(admin, c.id, "Saya cek ya", token());
  const n = st.kiriman.length;
  await masuk("hm3", "siap", { from: "6281200000003" });
  await diam();
  assert.equal(st.kiriman.length, n);
  await W.setPindah(false);
});

// ---------- Sapaan otomatis ----------
const mem = globalThis.__crmWaOtomatis;
const putar = async (jam = 10) => ((mem.bolehPada = mem.kirimPada = 0), O.putaranOtomatis(jam));
const jumlahTemplat = () => st.kiriman.filter((k) => k.type === "template").length;
const setel = (d) => O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, aktif: true, keadaan: ["trial", "belum_scan", "gagal_bayar"], ...d });
await cek("otomatis: bawaan mati; setelan diperiksa", async () => {
  assert.equal((await O.setelanOtomatis()).aktif, false);
  assert.equal(await putar(), false);
  await assert.rejects(O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, aktif: true, keadaan: [] }), /minimal satu/);
  assert.deepEqual(D.uraiOtomatis({ batasHari: 9999, jamMulai: 20, jamAkhir: 8, keadaan: ["x", "trial"] }), { ...D.SETELAN_OTOMATIS_AWAL, keadaan: ["trial"] });
});

let gita;
await cek("otomatis: hanya akun yang belum dihubungi, satu per putaran, terbaru dulu, tidak dua kali", async () => {
  gita = await calon("Gita", "6281200000011");
  const hani = await calon("Hani", "6281200000012");
  assert.deepEqual((await C.calonOtomatis(["trial"], [], 10)).map((x) => x.id), [hani.id, gita.id], "yang sudah disapa / chat / menolak tidak ikut");
  assert.equal((await C.hitungCalon()).trial, 2);
  await setel({});
  const n = jumlahTemplat();
  assert.equal(await putar(8), false);
  assert.match((await O.statusOtomatis()).tahan, /Di luar jam kirim/);
  assert.equal(jumlahTemplat(), n);
  assert.equal(await putar(), true);
  assert.equal(st.kiriman.at(-1).to, "6281200000012");
  assert.equal(await O.putaranOtomatis(10), false, "jarak antar pesan");
  assert.equal(await putar(), true);
  assert.equal(await putar(), false);
  assert.equal(jumlahTemplat(), n + 2);
  const s = (await O.sapaanAkun([gita.id, hani.id, tanpa.id]));
  assert.deepEqual([s.get(gita.id).status, s.get(gita.id).dibalas, s.has(tanpa.id)], ["terkirim", false, false]);
  const [h] = await sql`SELECT admin_id, pertama FROM crm_hubungi WHERE user_id = ${gita.id}`;
  assert.equal(h.admin_id, null);
});

await cek("otomatis: balasan atas sapaan dijawab AI yang tahu isi sapaannya", async () => {
  const n = st.kiriman.length;
  await masuk("oto1", "boleh, caranya gimana?", { from: "6281200000011" });
  await tunggu(() => st.kiriman.length > n, "jawaban atas sapaan");
  assert.match(`${hermes.at(-1).sistem}${hermes.at(-1).pesan}`, /Free trial Anda masih berjalan/);
  assert.equal((await O.sapaanAkun([gita.id])).get(gita.id).dibalas, true);
});

await cek("otomatis: setelah 3 hari pun keadaan yang sama tidak diulang; penolak tidak disapa lagi", async () => {
  await sql`UPDATE crm_hubungi SET pada = pada - ${4 * 86400}`;
  await sql`UPDATE crm_wa_chat SET terakhir_pada = terakhir_pada - ${4 * 86400}`;
  assert.ok(!(await C.calonOtomatis(["trial"], [], 10)).some((x) => x.id === gita.id));
  await sql`UPDATE crm_hubungi SET pada = pada - ${30 * 86400}`;
  assert.ok((await C.calonOtomatis(["trial"], [], 10)).some((x) => x.id === gita.id));
  await masuk("oto2", "tolong jangan chat saya lagi", { from: "6281200000011", received_at: new Date((KINI - 4 * 86400) * 1000).toISOString() });
  assert.ok(!(await C.calonOtomatis(["trial"], [], 10)).some((x) => x.id === gita.id));
  assert.equal((await W.dataInbox(null)).chat.find((c) => c.telepon === "6281200000011").berhenti, false);
  await assert.rejects(kirim(null, gita), /STOP/);
});

await cek("otomatis: batas & anggaran harian, template belum disetujui, saldo habis, jaringan putus", async () => {
  await sql`UPDATE crm_wa_chat SET stop_pada = 1 WHERE user_id IS NOT NULL`;
  const ira = await calon("Ira", "6281200000013");
  const n = jumlahTemplat();
  const tertahan = async (pola) => {
    assert.equal(await putar(), false);
    assert.match((await O.statusOtomatis()).tahan, pola);
  };
  await setel({ batasHari: 1 });
  await tertahan(/Batas 1 pesan/);
  await setel({ anggaranHari: 1000 });
  await tertahan(/Anggaran/);
  await setel({});
  const t = st.templat.find((x) => x.meta_name === D.TEMPLAT_CRM.trial.metaNama);
  t.status = "PENDING";
  await W.sinkronTemplat();
  await tertahan(/menunggu persetujuan Meta/);
  assert.ok(mem.keadaan.has("trial"), "keadaan ini ditahan sejam");
  // Disetujui Meta: pengecekan berkala melepas penahanannya tanpa menunggu sejam.
  t.statusMeta = "APPROVED";
  globalThis.__crmWa.cekTemplatPada = 0;
  await O.cekTemplat();
  assert.deepEqual([(await W.petaTemplat()).trial.status, mem.keadaan.size], ["APPROVED", 0]);
  await setel({});
  st.galatKirim = { status: 402, code: "insufficient_balance", message: "x" };
  await tertahan(/Saldo SendWia habis/);
  assert.equal(await hubungi(ira), 0, "belum dihitung dihubungi");
  assert.ok(!(await W.dataInbox(null)).chat.some((c) => c.telepon === "6281200000013"), "kiriman yang ditolak tidak membuat chat di Inbox");
  st.galatKirim = null;
  await setel({});
  st.tolakPeriksa = { code: "device_disconnected", message: "Device sedang disconnected" };
  await tertahan(/Nomor resmi terputus/);
  st.tolakPeriksa = null;
  assert.equal(mem.lewati.size, 0, "nomor kita yang terputus: akun calon tidak dilewati");
  assert.equal(jumlahTemplat(), n);
  assert.equal(await putar(), true);
});

await cek("otomatis: penerima yang ditolak dilewati sehari, antrean di belakangnya tetap jalan", async () => {
  const lina = await calon("Lina", "6281200000021");
  const mira = await calon("Mira", "6281200000022");
  st.galatKirim = { status: 422, code: "invalid_recipient", message: "Nomor tidak valid" };
  assert.equal(await putar(), false);
  st.galatKirim = null;
  assert.ok(mem.lewati.has(mira.id));
  assert.equal(await putar(), true);
  assert.equal(st.kiriman.at(-1).to, "6281200000021");
  assert.equal(await hubungi(lina), 1);
  mem.lewati.set(mira.id, 0);
  assert.equal(await putar(), true);
});

await cek("otomatis: rem mati sendiri saat banyak yang gagal, menyalakan lagi menghapus rem", async () => {
  const [c] = await sql`SELECT id FROM crm_wa_chat LIMIT 1`;
  await sql`INSERT INTO crm_wa_pesan(chat_id, masuk, jenis, status, pada, wa_id) SELECT ${c.id}, false, 'template', 'gagal', ${sekarang()}, 'rem' || g FROM generate_series(1, 12) g`;
  await calon("Joni", "6281200000014");
  assert.equal(await putar(), false);
  const s = await O.statusOtomatis();
  assert.equal(s.setelan.aktif, false);
  assert.match(s.rem.alasan, /gagal dalam 24 jam/);
  await sql`DELETE FROM crm_wa_pesan WHERE wa_id LIKE 'rem%'`;
  await setel({});
  assert.equal((await O.statusOtomatis()).rem, null);
  assert.equal(await putar(), true);
  await O.simpanOtomatis(D.SETELAN_OTOMATIS_AWAL);
});

await cek("sambung ulang menghapus webhook lama; putuskan: webhook mati, riwayat tetap ada", async () => {
  const lama = w();
  const kunciLama = jalurKunci();
  await W.sambungkan("swk_live_benar5678");
  assert.ok(st.webhook.find((x) => x.id === lama.id).dihapus);
  assert.equal(await W.terimaWebhookCrm(kunciLama, "{}", null), 404);
  assert.equal((await N.semuaNomor()).find((x) => x.wa_id === "6281100001234").id, resmi.id, "nomor & riwayat AI dipakai lagi");
  await W.putuskan();
  assert.equal(infoSesi(resmi.sesi).status, "BELUM_ADA");
  assert.equal(await W.resmiTersambung(), false);
  assert.ok(st.webhook.every((x) => x.dihapus));
  assert.ok((await W.dataInbox(chatBudi)).pesan.length > 5);
  await assert.rejects(W.balasChat(admin, chatBudi, "halo", token()), /belum disambungkan/);
});

await cek("5.000 chat & 100.000 pesan: Inbox tetap cepat", async () => {
  await sql`INSERT INTO crm_wa_chat(telepon, nama, terakhir_pada, terakhir_teks) SELECT '6289' || lpad(g::text, 9, '0'), 'Massal ' || g, ${KINI} - g, 'halo' FROM generate_series(1, 5000) g`;
  await sql`INSERT INTO crm_wa_pesan(chat_id, masuk, teks, status, pada) SELECT c.id, g % 2 = 0, 'pesan ' || g, 'terkirim', ${KINI} - g FROM crm_wa_chat c, generate_series(1, 20) g WHERE c.nama LIKE 'Massal%'`;
  await sql`ANALYZE crm_wa_chat, crm_wa_pesan`;
  await W.dataInbox(chatBudi);
  const t = performance.now();
  for (let i = 0; i < 20; i++) await W.dataInbox(chatBudi);
  const ms = (performance.now() - t) / 20;
  const kb = JSON.stringify(await W.dataInbox(chatBudi)).length / 1024;
  console.log(`      inbox + satu chat ${ms.toFixed(1)} ms · ${kb.toFixed(0)} KB`);
  assert.ok(ms < 50, "query Inbox terlalu lambat");
  const rencana = JSON.stringify(await sql`EXPLAIN SELECT id FROM crm_wa_pesan WHERE chat_id = ${chatBudi} ORDER BY id DESC LIMIT 100`);
  assert.match(rencana, /Index/);
  await sql`INSERT INTO users(email, nama, password_hash, created_at) SELECT 'massal' || g || '@uji.id', 'M' || g, 'x', ${KINI} - g FROM generate_series(1, 3000) g`;
  await sql`INSERT INTO numbers(sesi, label, created_at, user_id, wa_id) SELECT 'mm' || u.id, 'T', ${KINI}, u.id, '6288' || lpad(u.id::text, 9, '0') FROM users u WHERE u.email LIKE 'massal%'`;
  await sql`ANALYZE`;
  const ukur = async (fn) => {
    await fn();
    const a = performance.now();
    for (let i = 0; i < 5; i++) await fn();
    return (performance.now() - a) / 5;
  };
  const cari = await ukur(() => C.calonOtomatis(["trial", "gagal_bayar"], [], 1));
  const hitung = await ukur(() => C.hitungCalon());
  console.log(`      3.000 akun: cari calon ${cari.toFixed(0)} ms · hitung menunggu ${hitung.toFixed(0)} ms`);
  assert.ok(cari < 250 && hitung < 250);
});

console.log(`\nCRM WhatsApp resmi: ${lolos} uji lolos`);
tutup();
srvAi.close();
await sql.end();
await pg.berhenti?.();
process.exit(0);

// Uji follow-up (menu Follow-up WA) yang dikirim nomor WhatsApp resmi lewat SendWia: template per tahap, isi dinamis, batas &
// anggaran & rem bersama sapaan CRM, berhenti begitu dibalas, dan tidak dobel dengan CRM. SendWia & Hermes tiruan.
// Pakai: node --import ./uji/loader.mjs uji/uji-followup-resmi.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";
import { eventSendwia, mulaiSendwia } from "./sendwia-tiruan.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-followup-resmi");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
const { st, url, tutup } = await mulaiSendwia();
Object.assign(process.env, { DATABASE_URL: pg.url, DATA_DIR: path.join(tmp, "kosong"), AUTH_SECRET: "s".repeat(48), SENDWIA_API_URL: url, APP_URL: "https://uji.test", WA_SKALA_WAKTU: "0.02" });
let jawabAi = () => "paket untuk toko skincare";
let panggilanAi = 0;
const srvAi = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    if (req.url.endsWith("/models")) return res.end("{}");
    panggilanAi += 1;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: jawabAi(JSON.parse(b).messages) } }] }));
  });
});
await new Promise((r) => srvAi.listen(0, "127.0.0.1", r));
process.env.HERMES_API_URL = `http://127.0.0.1:${srvAi.address().port}`;
process.env.HERMES_API_KEY = "uji";

const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db, sekarang, setSetting, getSetting } = await lib("src/lib/db.ts");
const F = await lib("src/lib/followup.ts");
const FP = await lib("src/lib/followup-prospek.ts");
const W = await lib("src/lib/crm-wa.ts");
const O = await lib("src/lib/crm-wa-otomatis.ts");
const D = await lib("src/lib/crm-wa-def.ts");
const C = await lib("src/lib/crm.ts");
const T = await lib("src/lib/tautan-bayar.ts");
const P = await lib("src/lib/pengguna.ts");
const { tambahNomor, segarkanNomor } = await lib("src/lib/numbers.ts");
const sql = await db();
const KINI = sekarang();
const JAM = 3600;
const HARI = 86400;
let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};

// Nomor CS: terputus (tidak ada soket) sepanjang uji, jadi setiap kiriman pasti lewat SendWia.
const cs = await tambahNomor("GercepBot", null);
await sql`UPDATE numbers SET wa_id = '62895354873838' WHERE id = ${cs.id}`;
segarkanNomor();
await setSetting("kuota_percobaan", "2");
await setSetting("kuota_percobaan_ulang", "sekali");
await setSetting("kuota_percobaan_hari", "0");
let urut = 0;
/** Chat di nomor CS: pelanggan bertanya, bot menjawab, lalu diam selama `diam` detik. */
async function chat(nama, telepon, diam, { minat = 1, kunci = `k-${++urut}` } = {}) {
  const t = KINI - diam;
  const [p] = await sql`
    INSERT INTO percakapan(number_id, kunci, telepon, nama, alamat, terakhir_pada, masuk_n, pengirim_akhir, prospek, minat, minat_pada, masuk_pada)
    VALUES (${cs.id}, ${kunci}, ${telepon}, ${nama}, ${telepon ? `${telepon}@s.whatsapp.net` : null}, ${t}, 1, 1, 1, ${minat}, ${t}, ${t - 60}) RETURNING id`;
  await sql`INSERT INTO pesan_chat(percakapan_id, peran, teks, waktu) VALUES (${p.id}, 0, 'kak untuk toko skincare bisa? harganya berapa', ${t - 60}), (${p.id}, 1, 'Bisa kak, ada paket Starter.', ${t})`;
  return kunci;
}
const baris = async (k) => (await sql`SELECT * FROM followup_prospek WHERE kunci = ${k}`)[0];
const tempo = (k) => sql`UPDATE followup_prospek SET jadwal = ${KINI - 10} WHERE kunci = ${k}`;
const otomatis = () => globalThis.__crmWaOtomatis;
/** Template sebelumnya dimundurkan sehari (jeda 20 jam per nomor & batas harian), lalu satu putaran tanpa jeda acak. */
const besok = () => sql`UPDATE crm_wa_pesan SET pada = pada - ${HARI}`;
async function putaran() {
  otomatis().kirimPada = 0;
  globalThis.__waFollowupProspek.pindaiPada = 0;
  await F.putaranFollowup();
}
const hook = async (type, data) => {
  const w = st.webhook.filter((x) => !x.dihapus).at(-1);
  const e = eventSendwia(w.rahasia, type, { account_id: "acc_resmi", ...data });
  assert.equal(await W.terimaWebhookCrm(w.url.split("/").at(-1), e.body, e.tanda), 200);
};
const balas = (dari, teks) => hook("message.received", { from: dari, contact_name: "x", message_id: `m-${++urut}`, type: "text", text: teks, received_at: new Date().toISOString() });
const setelan = { aktif: false, nomorId: cs.id, lewat: "resmi", batasHarian: 60, jamMulai: 0, jamSelesai: 24, tundaJam: 24, pengingatHari: 3 };
F.mulaiFollowup();
for (const t of ["timer", "timerPindai", "timerUsaha"]) clearInterval(globalThis.__waFollowup[t]);
await F.simpanPengaturanFollowup(setelan);
await FP.simpanPengaturanProspek({ aktif: true, jedaPanasJam: 1, jedaHangatJam: 3, tahap2Jam: 24, tahap3Jam: 48, maksTahap: 3 });

await cek("bawaan: follow-up dikirim nomor resmi; belum tersambung = tidak ada yang terkirim, alasannya tampil", async () => {
  await setSetting("followup", JSON.stringify({ aktif: true }));
  assert.equal((await F.pengaturanFollowup()).lewat, "resmi");
  await F.simpanPengaturanFollowup(setelan);
  const k = await chat("Hana", "628333000001", 4 * JAM);
  await putaran();
  assert.equal((await baris(k)).tahap, 0);
  const s = await F.statusMesinFollowup();
  assert.deepEqual([s.resmi, s.tahan], [null, "WhatsApp resmi belum disambungkan"]);
  await sql`DELETE FROM followup_prospek`;
  await sql`DELETE FROM percakapan`;
});

await W.sambungkan("swk_live_benar1234");
await W.ajukanTemplat();

let hana;
await cek("template belum disetujui Meta: ditunda dengan alasan, AI tidak dipanggil berulang", async () => {
  hana = await chat("Hana", "628333000001", 4 * JAM);
  await putaran();
  const b = await baris(hana);
  assert.deepEqual([b.status, b.tahap, b.topik], ["jalan", 0, "paket untuk toko skincare"]);
  assert.match(b.alasan, /belum disetujui Meta/);
  assert.ok(b.jadwal > KINI + 1800, "dicoba lagi sejam kemudian, bukan tiap menit");
  const n = panggilanAi;
  await tempo(hana);
  await putaran();
  assert.equal(panggilanAi, n, "topik yang sudah ada dipakai lagi");
  for (const t of st.templat) t.status = "APPROVED";
  await W.sinkronTemplat();
});

await cek("prospek 1: template berisi nama, topik chat, dan paket dari database; nomor CS yang terputus tidak menghalangi", async () => {
  await tempo(hana);
  await putaran();
  const k = st.kiriman.at(-1);
  assert.deepEqual([k.from, k.to, k.type], ["acc_resmi", "628333000001", "template"]);
  const nilai = k.components[0].parameters.map((x) => x.text);
  assert.deepEqual(nilai.slice(0, 2), ["Hana", "paket untuk toko skincare"]);
  assert.match(nilai[2], /^paket .+ Rp[\d.]+ untuk \d+ hari$/);
  const b = await baris(hana);
  assert.deepEqual([b.tahap, b.status, b.tujuan], [1, "jalan", "628333000001"]);
  assert.match(b.pesan1, /^Halo Hana, kami dari tim ChatGerCep\.\n\nAnda sempat bertanya ke CS kami soal paket untuk toko skincare\./);
  assert.equal((await F.statusMesinFollowup()).kirimHariIni, 1);
});

await cek("pesan 2 hanya bila pesan 1 sampai ke HP; status SendWia diteruskan ke follow-up", async () => {
  await hook("message.status", { message_id: st.kiriman.length === 1 ? "wamid.1" : `wamid.${st.kiriman.length}`, status: "delivered" });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal((await baris(hana)).ack1, 3);
  await tempo(hana);
  const n = st.kiriman.length;
  await putaran();
  assert.equal(st.kiriman.length, n, "belum 20 jam sejak template terakhir ke nomor ini");
  assert.match((await baris(hana)).alasan, /baru saja dikirimi/);
  await besok();
  await tempo(hana);
  await putaran();
  assert.equal((await baris(hana)).tahap, 2);
  assert.equal(st.kiriman.length, n + 1);
});

await cek("dibalas di nomor resmi: rangkaian langsung berhenti, dijawab tautan ke nomor CS", async () => {
  await balas("628333000001", "boleh kak, mau dibantu");
  const b = await baris(hana);
  assert.equal(b.status, "dibalas");
  assert.ok(b.dibalas);
  for (let i = 0; i < 100 && st.kiriman.at(-1).type !== "text"; i++) await new Promise((r) => setTimeout(r, 20));
  assert.match(st.kiriman.at(-1).text.body, /wa\.me\/62895354873838/);
  await besok();
  await tempo(hana);
  const n = st.kiriman.length;
  await putaran();
  assert.equal(st.kiriman.length, n);
});

await cek("menolak: berhenti permanen di follow-up maupun sapaan CRM", async () => {
  const k = await chat("Sinta", "628333000002", 4 * JAM);
  await putaran();
  assert.equal((await baris(k)).tahap, 1);
  await balas("628333000002", "jangan chat saya lagi");
  assert.equal((await baris(k)).status, "stop");
  assert.equal((await sql`SELECT COUNT(*)::int AS n FROM followup_stop WHERE kunci = ${k}`)[0].n, 1);
  assert.ok((await sql`SELECT stop_pada FROM crm_wa_chat WHERE telepon = '628333000002'`)[0].stop_pada);
});

await cek("AI melewati chat yang tidak pantas; nomor tersembunyi & pesan AI aneh ditangani", async () => {
  const n = st.kiriman.length;
  jawabAi = () => "<lewati>sudah bilang tidak jadi</lewati>";
  const a = await chat("Adi", "628333000003", 4 * JAM);
  await putaran();
  assert.deepEqual([(await baris(a)).status, (await baris(a)).alasan], ["batal", "Dilewati AI: sudah bilang tidak jadi"]);
  jawabAi = () => "promo Rp1.000 cek https://jahat.test ya";
  const b = await chat("Bram", null, 4 * JAM);
  await putaran();
  assert.equal((await baris(b)).status, "batal");
  assert.equal(st.kiriman.length, n);
  const c = await chat("Cici", "628333000004", 4 * JAM);
  await putaran();
  assert.equal((await baris(c)).topik, "AI ChatGerCep untuk membalas chat WhatsApp", "topik berisi harga/tautan diganti yang umum");
  assert.equal(st.kiriman.length, n + 1);
  jawabAi = () => "paket untuk toko skincare";
});

await cek("batas & anggaran harian dihitung bersama sapaan CRM; jarak antar pesan juga", async () => {
  const k = await chat("Dina", "628333000005", 4 * JAM);
  const n = st.kiriman.length;
  await F.putaranFollowup(); // kirimPada belum lewat
  assert.equal(st.kiriman.length, n, "jarak 1-3 menit sejak template terakhir");
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, batasHari: 1 });
  await putaran();
  assert.equal(st.kiriman.length, n);
  assert.match((await F.statusMesinFollowup()).tahan, /Batas 1 pesan/);
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, anggaranHari: 1500 });
  await putaran();
  assert.equal(st.kiriman.length, n, "sisa anggaran tidak cukup untuk satu template");
  await O.simpanOtomatis(D.SETELAN_OTOMATIS_AWAL);
  await tempo(k);
  await putaran();
  assert.equal(st.kiriman.length, n + 1);
});

await cek("jam kirim mengikuti setelan follow-up", async () => {
  const jam = new Date(Date.now() + 7 * JAM * 1000).getUTCHours();
  await F.simpanPengaturanFollowup({ ...setelan, jamMulai: (jam + 2) % 23, jamSelesai: ((jam + 2) % 23) + 1 });
  const k = await chat("Erni", "628333000006", 4 * JAM);
  const n = st.kiriman.length;
  await putaran();
  assert.equal(st.kiriman.length, n);
  assert.equal((await baris(k)).status, "jalan", "tetap masuk antrean");
  await F.simpanPengaturanFollowup(setelan);
  await putaran();
  assert.equal(st.kiriman.length, n + 1);
});

await cek("rem: banyak yang gagal = sapaan CRM & follow-up berhenti, admin melepasnya dari halaman follow-up", async () => {
  const [c] = await sql`SELECT id FROM crm_wa_chat LIMIT 1`;
  await sql`INSERT INTO crm_wa_pesan(chat_id, masuk, jenis, status, pada, wa_id) SELECT ${c.id}, false, 'template', 'gagal', ${KINI}, 'rem' || g FROM generate_series(1, 12) g`;
  const k = await chat("Fitri", "628333000007", 4 * JAM);
  const n = st.kiriman.length;
  await putaran();
  assert.equal(st.kiriman.length, n);
  assert.match((await F.statusMesinFollowup()).rem.alasan, /pesan gagal/);
  await putaran();
  assert.equal(st.kiriman.length, n);
  await new Promise((r) => setTimeout(r, 1100));
  await F.lepasRemFollowup();
  assert.equal((await F.statusMesinFollowup()).rem, null);
  await tempo(k);
  await putaran();
  assert.equal(st.kiriman.length, n + 1, "kegagalan sebelum rem dilepas tidak dihitung lagi");
});

await cek("akun gratis: sapaan memakai template keadaannya, pengingat memberi paket yang pas + tautan bayar; CRM tidak menyusul", async () => {
  await FP.simpanPengaturanProspek({ ...(await FP.pengaturanProspek()), aktif: false });
  await F.simpanPengaturanFollowup({ ...setelan, aktif: true });
  const u = await P.buatAkun({ email: "gita@uji.id", nama: "Gita Ayu", password: "rahasia-uji-01" });
  const n = await tambahNomor("Toko", u.id);
  await sql`UPDATE numbers SET wa_id = '628444000001' WHERE id = ${n.id}`;
  await sql`UPDATE users SET kuota_habis_diberitahu = ${KINI}, percobaan_mulai = ${KINI - HARI} WHERE id = ${u.id}`;
  segarkanNomor();
  await sql`INSERT INTO ai_pakai(number_id, waktu, penyedia, ms) VALUES (${n.id}, ${sekarang() + 1}, 'hermes', 10), (${n.id}, ${sekarang() + 2}, 'hermes', 10)`;
  await chat("Gita", "628444000001", 4 * HARI);
  await F.pindai();
  await sql`UPDATE followup SET jadwal = ${KINI - 10} WHERE user_id = ${u.id}`;
  const awal = st.kiriman.length;
  await putaran();
  const f = async () => (await sql`SELECT * FROM followup WHERE user_id = ${u.id}`)[0];
  assert.equal((await f()).status, "terkirim", (await f()).alasan);
  assert.equal(st.kiriman.length, awal + 1);
  assert.match((await f()).pesan1, /^Halo Gita, .*Free trial Anda sudah selesai karena kuota balasan AI gratisnya sudah terpakai semua/s);
  assert.equal((await C.satuCrm(u.id)).keadaan, "trial_habis");
  assert.deepEqual(await C.calonOtomatis(["trial_habis"]), [], "CRM tahu akun ini sudah disapa");

  await hook("message.status", { message_id: `wamid.${st.kiriman.length}`, status: "read" });
  await new Promise((r) => setTimeout(r, 50));
  await besok();
  await sql`UPDATE followup SET jadwal = ${KINI - 10} WHERE user_id = ${u.id}`;
  await putaran();
  const k = st.kiriman.at(-1);
  assert.equal((await f()).tahap, 2, (await f()).alasan);
  assert.match((await f()).pesan2, /AI di nomor \+628444000001 masih berhenti .* yang paling pas paket .+ Rp[\d.]+ untuk \d+ hari/);
  const kode = T.uraiKodeBayar(k.components.find((x) => x.type === "button").parameters[0].text);
  assert.equal(kode.userId, u.id, "tombolnya membuka halaman bayar akun itu");
});

await cek("akun yang sudah disapa CRM tidak disapa lagi oleh follow-up", async () => {
  const u = await P.buatAkun({ email: "hadi@uji.id", nama: "Hadi", password: "rahasia-uji-01" });
  const n = await tambahNomor("Toko", u.id);
  await sql`UPDATE numbers SET wa_id = '628444000002' WHERE id = ${n.id}`;
  segarkanNomor();
  await sql`INSERT INTO ai_pakai(number_id, waktu, penyedia, ms) VALUES (${n.id}, ${sekarang() + 1}, 'hermes', 10), (${n.id}, ${sekarang() + 2}, 'hermes', 10)`;
  await chat("Hadi", "628444000002", 5 * HARI);
  await F.pindai();
  await sql`INSERT INTO crm_hubungi(user_id, keadaan, pada) VALUES (${u.id}, 'trial_habis', ${KINI - 5 * HARI})`;
  await sql`UPDATE followup SET jadwal = ${KINI - 10} WHERE user_id = ${u.id}`;
  const awal = st.kiriman.length;
  await putaran();
  const [f] = await sql`SELECT status, alasan FROM followup WHERE user_id = ${u.id}`;
  assert.deepEqual([f.status, f.alasan], ["batal", "Sudah dihubungi dari menu CRM"]);
  assert.equal(st.kiriman.length, awal);
});

await cek("balasan masuk di 50.000 baris follow-up tetap cepat", async () => {
  await sql`INSERT INTO followup_prospek(kunci, number_id, status, tujuan, minat, tahap, jadwal, siklus, dibuat, diperbarui) SELECT 'b' || g, ${cs.id}, 'selesai', '6289' || g, 1, 1, 0, 0, 0, 0 FROM generate_series(1, 50000) g`;
  await sql`ANALYZE followup_prospek`;
  const t = performance.now();
  for (let i = 0; i < 20; i++) await F.balasanResmi("628999", false);
  const ms = (performance.now() - t) / 20;
  console.log(`      ${ms.toFixed(2)} ms per balasan`);
  assert.ok(ms < 10);
});

console.log(`\nFollow-up lewat WhatsApp resmi: ${lolos} uji lolos`);
tutup();
srvAi.close();
await sql.end();
await pg.berhenti?.();
process.exit(0);

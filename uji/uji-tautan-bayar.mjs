// Uji nomor WhatsApp wajib saat bayar, tautan bayar langsung (/b/{kode}), keadaan "belum dibayar", tombol di template WhatsApp
// resmi, dan jejak aktivitas akun. Midtrans & SendWia tiruan; tidak ada jaringan keluar.
// Pakai: node --import ./uji/loader.mjs uji/uji-tautan-bayar.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";
import { mulaiSendwia } from "./sendwia-tiruan.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-tautan-bayar");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
const { st, url, tutup } = await mulaiSendwia();
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "kosong");
process.env.AUTH_SECRET = "s".repeat(48);
process.env.SENDWIA_API_URL = url;
process.env.APP_URL = "https://uji.test";
process.env.MIDTRANS_SERVER_KEY = "SB-Mid-server-uji";
process.env.MIDTRANS_MODE = "sandbox";

// Midtrans tiruan: tagihan dibuat & statusnya diatur dari uji.
const dunia = new Map();
const charge = [];
let midtransMati = false;
const asli = globalThis.fetch;
globalThis.fetch = async (u, o = {}) => {
  u = String(u);
  if (u.startsWith(url)) return asli(u, o);
  const jawab = (x) => new Response(JSON.stringify(x), { status: 200, headers: { "content-type": "application/json" } });
  if (midtransMati) throw new Error("midtrans tidak menjawab");
  if (u.endsWith("/v2/charge")) {
    const b = JSON.parse(o.body);
    charge.push(b);
    dunia.set(b.transaction_details.order_id, { status: "pending", jumlah: b.transaction_details.gross_amount });
    const exp = new Date(Date.now() + 1440 * 60_000 + 7 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
    return jawab({ status_code: "201", transaction_status: "pending", qr_string: "00020101QR", expiry_time: exp, actions: [{ name: "deeplink-redirect", url: "https://gopay.test/x" }] });
  }
  const s = /\/v2\/([^/]+)\/(status|cancel)$/.exec(u);
  const d = s && dunia.get(decodeURIComponent(s[1]));
  if (!d) return new Response("{}", { status: 404 });
  if (s[2] === "cancel") d.status = "cancel";
  return jawab({ status_code: "200", order_id: decodeURIComponent(s[1]), transaction_status: d.status, gross_amount: `${d.jumlah}.00`, payment_type: "qris" });
};

const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db, sekarang } = await lib("src/lib/db.ts");
const L = await lib("src/lib/langganan.ts");
const T = await lib("src/lib/tautan-bayar.ts");
const J = await lib("src/lib/jejak-akun.ts");
const { sebutKejadian } = await lib("src/lib/jejak-akun-teks.ts");
const F = await lib("src/lib/format.ts");
const C = await lib("src/lib/crm.ts");
const W = await lib("src/lib/crm-wa.ts");
const D = await lib("src/lib/crm-wa-def.ts");
const O = await lib("src/lib/crm-wa-otomatis.ts");
const P = await lib("src/lib/pengguna.ts");
const G = await lib("src/lib/gateway.ts");
const sql = await db();
const KINI = sekarang();
const HARI = 86400;
let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};
const akun = (n) => P.buatAkun({ email: `${n.toLowerCase()}@uji.id`, nama: n, password: "rahasia-uji-01" });
const starter = (await L.daftarPaket()).find((p) => p.aktif && p.harga > 0);
const g = await G.adapterKanal("gopay");
const budi = await akun("Budi");
const tagih = (u, kembali) => L.mulaiBayar(g, { id: u.id, email: `${u.id}@uji.id`, nama: "X" }, starter, "gopay", "https://uji.test", undefined, kembali);
const mundur = (order, dtk) => sql`UPDATE transaksi SET dibuat = dibuat - ${dtk} WHERE order_id = ${order}`;
const isiPesan = async (u) => {
  const b = await C.satuCrm(u.id);
  const t = D.TEMPLAT_CRM[b.keadaan];
  return { b, isi: D.isiTemplat(t, t.nilai(b, sekarang())) };
};

await cek("nomor pembeli: format bebas dirapikan, nomor rumah/kosong ditolak, nomor luar negeri boleh", () => {
  assert.equal(F.rapikanTeleponPembeli("0812-3456-7890"), "6281234567890");
  assert.equal(F.rapikanTeleponPembeli("+62 812 3456 7890"), "6281234567890");
  assert.equal(F.rapikanTeleponPembeli("81234567890"), "6281234567890");
  assert.equal(F.rapikanTeleponPembeli("+60 12 345 6789"), "60123456789");
  for (const x of ["", "021-5551234", "08123", "abc", null, undefined, {}, "0".repeat(500)]) assert.equal(F.rapikanTeleponPembeli(x), null, String(x));
});

await cek("nomor pembeli: saran dari nomor yang dikenal, lalu yang disimpan menang dan jadi tujuan CRM", async () => {
  await sql`INSERT INTO numbers(sesi, label, created_at, user_id, wa_id) VALUES ('s-budi', 'Toko', ${KINI}, ${budi.id}, '6281200000001')`;
  assert.deepEqual(await L.teleponPembeli(budi.id), { telepon: "6281200000001", tersimpan: false });
  await L.simpanTeleponPembeli(budi.id, "6281234567890");
  assert.deepEqual(await L.teleponPembeli(budi.id), { telepon: "6281234567890", tersimpan: true });
  const b = await C.satuCrm(budi.id);
  assert.deepEqual([b.telepon, b.sumber], ["6281234567890", "bayar"]);
  assert.equal((await C.daftarCrm({ cari: "0812345678" })).daftar[0].id, budi.id);
});

await cek("kode bayar: terikat akun + paket, diubah / kedaluwarsa / akun diblokir ditolak, tidak memuat data pribadi", async () => {
  const k = T.kodeBayar(budi.id, starter.id);
  assert.match(k, /^[a-z0-9-]+-[\w-]{16}$/);
  assert.equal((await T.pembeliTautan(k)).user.id, budi.id);
  const [u, p, h, ...s] = k.split("-");
  assert.equal(T.uraiKodeBayar([(budi.id + 1).toString(36), p, h, ...s].join("-")), null, "akun lain");
  assert.equal(T.uraiKodeBayar([u, (starter.id + 1).toString(36), h, ...s].join("-")), null, "paket lain");
  for (const x of ["", "a", "langganan", `${k}x`, k.slice(0, -1), null, 5, "../../etc"]) assert.equal(T.uraiKodeBayar(x), null);
  assert.ok(T.uraiKodeBayar(k, KINI + 29 * HARI));
  assert.equal(T.uraiKodeBayar(k, KINI + 33 * HARI), null);
  assert.equal(T.samarkanEmail("budi.santoso@gmail.com"), "bu***@gmail.com");
  assert.equal(T.samarkanEmail("b@x.id"), "b***@x.id");
  await sql`UPDATE users SET status = 'diblokir' WHERE id = ${budi.id}`;
  assert.equal(await T.pembeliTautan(k), null);
  await sql`UPDATE users SET status = 'aktif' WHERE id = ${budi.id}`;
});

let order;
await cek("belum dibayar: baru 1 jam = belum ditagih; sesudahnya template menyebut layanan, metode, batas bayar", async () => {
  const kode = T.kodeBayar(budi.id, starter.id);
  order = (await tagih(budi, `https://uji.test/b/${kode}`)).orderId;
  assert.equal(charge.at(-1).gopay.callback_url, `https://uji.test/b/${kode}`, "selesai di GoPay kembali ke tautan, bukan halaman login");
  assert.notEqual((await C.satuCrm(budi.id)).keadaan, "belum_bayar", "mungkin masih sedang membayar");
  await mundur(order, 3700);
  const { b, isi } = await isiPesan(budi);
  assert.equal(b.keadaan, "belum_bayar");
  assert.match(isi, new RegExp(`Tagihan paket ${starter.nama} Rp[\\d.]+ lewat GoPay masih menunggu pembayaran sampai .* pukul \\d\\d\\.\\d\\d WIB\\.`));
  assert.ok(b.pesan.includes(`https://uji.test/b/${kode}`), "pesan manual juga membawa tautan bayarnya");
  assert.equal((await C.hitungCrm()).belum_bayar, 1);
});

await cek("template: semua diajukan, yang soal pembayaran bertombol URL; kiriman membawa kode akun itu", async () => {
  await W.sambungkan("swk_live_benar1234");
  assert.equal((await W.ajukanTemplat()).diajukan, 12);
  const kirim = st.permintaan.filter((x) => x.metode === "POST" && x.jalur === "/api/v2/templates").map((x) => x.j);
  const tombol = Object.fromEntries(kirim.map((x) => [x.meta_name, x.buttons?.[0]]));
  for (const k of ["belum_bayar", "gagal_bayar", "mau_habis", "paket_habis"]) {
    const t = tombol[D.TEMPLAT_CRM[k].metaNama];
    assert.deepEqual([t.type, t.url], ["URL", "https://chatgercep.com/b/{{1}}"], k);
    assert.ok(t.text.length <= 25 && t.example, k);
  }
  for (const k of ["trial_habis", "belum_scan", "trial", "berlangganan"]) assert.equal(tombol[D.TEMPLAT_CRM[k].metaNama], undefined, k);
  for (const t of st.templat) t.status = "APPROVED";
  await W.sinkronTemplat();
});

await cek("otomatis: provider ditanya dulu; tidak menjawab = ditunda, masih menunggu = dikirim dengan tombol bayar", async () => {
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, aktif: true, keadaan: ["belum_bayar"] });
  midtransMati = true;
  assert.equal(await O.putaranOtomatis(10), false);
  assert.equal(st.kiriman.length, 0);
  midtransMati = false;
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, aktif: true, keadaan: ["belum_bayar"] });
  assert.equal(await O.putaranOtomatis(10), true);
  const k = st.kiriman.at(-1);
  assert.equal(k.to, "6281234567890");
  const t = k.components.find((x) => x.type === "button");
  assert.deepEqual([t.sub_type, t.index], ["url", "0"]);
  assert.equal(T.uraiKodeBayar(t.parameters[0].text).userId, budi.id);
});

await cek("otomatis: yang sudah membayar (webhook terlambat) tidak ditagih, paketnya malah langsung aktif", async () => {
  const sari = await akun("Sari");
  await L.simpanTeleponPembeli(sari.id, "6281299990000");
  const o = (await tagih(sari)).orderId;
  await mundur(o, 3700);
  dunia.get(o).status = "settlement";
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, aktif: true, keadaan: ["belum_bayar"] });
  const n = st.kiriman.length;
  assert.equal(await O.putaranOtomatis(10), false);
  assert.equal(st.kiriman.length, n);
  assert.equal((await L.langgananAktif(sari.id)).nama_paket, starter.nama);
});

await cek("bayar dari tautan: lunas di provider -> paket aktif di akun pemilik tautan, sekali", async () => {
  dunia.get(order).status = "settlement";
  assert.equal(await L.statusTagihan(budi.id, order), "menunggu", "provider ditanya paling cepat tiap 20 detik");
  await L.terapkanStatus(order);
  await L.terapkanStatus(order);
  assert.equal((await L.tagihanTerakhirPaket(budi.id, starter.id)).status, "lunas");
  assert.equal((await sql`SELECT COUNT(*)::int AS n FROM langganan WHERE user_id = ${budi.id}`)[0].n, 1);
  assert.equal((await C.satuCrm(budi.id)).keadaan, "berlangganan");
});

await cek("paket yang sudah dihapus: tombol tetap sah dan mengarah ke Langganan", async () => {
  const rudi = await akun("Rudi");
  await L.simpanTeleponPembeli(rudi.id, "6281299990001");
  await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${rudi.id}, 'Lama', ${KINI - 40 * HARI}, ${KINI - HARI}, 1, 10, 'admin')`;
  const p = await W.pratinjauTemplat(rudi.id);
  assert.deepEqual([p.keadaan, p.tombol, p.boleh], ["paket_habis", "Aktifkan lagi", true]);
  const b = st.permintaan.findLast((x) => x.jalur.endsWith("/preflight")).j;
  assert.equal(b.components[1].parameters[0].text, "langganan");
});

await cek("setelan lama (sebelum ada Belum dibayar) ikut menyapa belum dibayar; yang sengaja dimatikan tetap mati", async () => {
  const { setSetting } = await lib("src/lib/db.ts");
  await setSetting("crm_wa_otomatis", JSON.stringify({ aktif: false, keadaan: ["gagal_bayar", "trial_habis"] }));
  assert.deepEqual((await O.setelanOtomatis()).keadaan, ["belum_bayar", "gagal_bayar", "trial_habis"]);
  await O.simpanOtomatis({ ...D.SETELAN_OTOMATIS_AWAL, keadaan: ["gagal_bayar"] });
  assert.deepEqual((await O.setelanOtomatis()).keadaan, ["gagal_bayar"]);
});

await cek("balasan dari nomor yang diisi saat bayar dikenali sebagai akun itu", async () => {
  const { konteksAkun } = await lib("src/lib/followup.ts");
  const dewi = await akun("Dewi");
  const o = (await tagih(dewi)).orderId;
  await mundur(o, 3700);
  const k = await konteksAkun(dewi.id);
  assert.match(k, /masih menunggu dibayar lewat GoPay/);
  assert.equal(T.uraiKodeBayar(/\/b\/([\w-]+)/.exec(k)[1]).userId, dewi.id, "AI memegang tautan bayar akun ini");
});

await cek("jejak: urut terbaru, tidak dobel dalam jeda, staf tidak dicatat, semua jenis punya kalimat", async () => {
  await J.catatJejak(budi.id, "buka_bayar", "Starter", 1800);
  await J.catatJejak(budi.id, "buka_bayar", "Starter", 1800);
  await J.catatJejak(budi.id, "buka_bayar", "Bisnis", 1800);
  const w = await J.garisWaktu(budi.id);
  assert.equal(w.filter((x) => x.jenis === "buka_bayar").length, 2);
  for (const j of ["daftar", "isi_telepon", "tagihan_dibuat", "tagihan_lunas", "wa_sapa"]) assert.ok(w.some((x) => x.jenis === j), j);
  assert.deepEqual(w.map((x) => x.pada), w.map((x) => x.pada).sort((a, b) => b - a));
  for (const x of w) assert.notEqual(sebutKejadian(x).teks, x.jenis);
  assert.match(sebutKejadian(w.find((x) => x.jenis === "tagihan_dibuat")).rinci, /Rp[\d.]+ lewat GoPay$/);
  const admin = await P.buatAkun({ email: "a@uji.id", nama: "A", password: "rahasia-uji-01", peran: "admin" });
  await J.catatJejak(admin.id, "masuk");
  assert.equal((await sql`SELECT COUNT(*)::int AS n FROM jejak_akun WHERE user_id = ${admin.id}`)[0].n, 0);
  assert.equal((await J.jejakTerakhir([budi.id, admin.id])).size, 1);
});

await cek("300.000 jejak: garis waktu & jejak terakhir satu halaman tetap cepat", async () => {
  await sql`INSERT INTO users(email, nama, password_hash, created_at) SELECT 'm' || g || '@uji.id', 'M', 'x', ${KINI} FROM generate_series(1, 3000) g`;
  await sql`INSERT INTO jejak_akun(user_id, jenis, pada) SELECT u.id, 'masuk', ${KINI} - g * 3600 FROM users u, generate_series(1, 100) g WHERE u.email LIKE 'm%'`;
  await sql`ANALYZE jejak_akun`;
  const ids = (await sql`SELECT id FROM users WHERE email LIKE 'm%' ORDER BY id LIMIT 25`).map((x) => x.id);
  const ukur = async (fn) => {
    await fn();
    const t = performance.now();
    for (let i = 0; i < 10; i++) await fn();
    return (performance.now() - t) / 10;
  };
  const a = await ukur(() => J.garisWaktu(ids[0])), b = await ukur(() => J.jejakTerakhir(ids)), c = await ukur(() => T.pembeliTautan(T.kodeBayar(budi.id, starter.id)));
  console.log(`      garis waktu ${a.toFixed(1)} ms · jejak 25 akun ${b.toFixed(1)} ms · buka tautan ${c.toFixed(1)} ms`);
  assert.ok(a < 40 && b < 40 && c < 20);
});

console.log(`\nTautan bayar & jejak akun: ${lolos} uji lolos`);
tutup();
await sql.end();
await pg.berhenti?.();
process.exit(0);

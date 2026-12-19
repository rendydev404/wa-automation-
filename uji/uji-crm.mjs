// Uji CRM internal (src/lib/crm.ts, crm-def.ts): keadaan tiap akun (prioritas CASE), sumber nomor WhatsApp (chat CS >
// nomor pribadi > nomor yang di-scan), pesan per keadaan, tautan wa.me, saring/cari/kursor, hitungan per tab, catatan
// "dihubungi", dan waktu query di 3.000 akun. Tidak ada kiriman WhatsApp sama sekali. PostgreSQL 15 sungguhan.
// Pakai: node --import ./uji/loader.mjs uji/uji-crm.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-crm");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "kosong");
process.env.AUTH_SECRET = "s".repeat(48);
const keluar = [];
globalThis.fetch = async (url) => {
  keluar.push(String(url));
  return new Response("{}", { status: 404 });
};
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);

const { db, sekarang, setSetting } = await lib("src/lib/db.ts");
const C = await lib("src/lib/crm.ts");
const D = await lib("src/lib/crm-def.ts");
const P = await lib("src/lib/pengguna.ts");
const sql = await db();

let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};

const KINI = sekarang();
const HARI = 86400;
await setSetting("kuota_percobaan_ulang", "sekali");
await setSetting("kuota_percobaan_hari", "3");

const akun = async (email, nama = email.split("@")[0], peran = "user") => P.buatAkun({ email, nama, password: "rahasia-uji-01", peran });
let urutSesi = 0;
const nomor = async (user, { wa = null, pribadi = null } = {}) => {
  const [n] = await sql`
    INSERT INTO numbers(sesi, label, created_at, user_id, wa_id, teruskan_ke, last_connected_at)
    VALUES (${`s-uji-${urutSesi++}`}, 'Toko', ${KINI}, ${user?.id ?? null}, ${wa}, ${pribadi}, ${wa ? KINI : null}) RETURNING id`;
  return n.id;
};
const langganan = (user, mulai, sampai, nama = "Starter") =>
  sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${user.id}, ${nama}, ${mulai}, ${sampai}, 1, 1000, 'midtrans')`;
const [paketStarter] = await sql`SELECT id FROM paket ORDER BY id LIMIT 1`;
let urutOrder = 0;
const tagihan = (user, status, lalu, nama = "Pro") =>
  sql`INSERT INTO transaksi(order_id, user_id, paket_id, nama_paket, jumlah, status, dibuat)
      VALUES (${`WA-${user.id}-${KINI - lalu}-${urutOrder++}`}, ${user.id}, ${paketStarter.id}, ${nama}, 99000, ${status}, ${KINI - lalu})`;

// Nomor CS + chat CS yang ditautkan ke akun.
const cs = await nomor(null, { wa: "62895354873838" });

const belumScan = await akun("belum@uji.id", "Budi Santoso");
const trial = await akun("trial@uji.id", "Citra");
await nomor(trial, { wa: "6281111111111" });
await sql`UPDATE users SET percobaan_mulai = ${KINI - HARI} WHERE id = ${trial.id}`;
const trialHabis = await akun("habis@uji.id", "Dodi");
await nomor(trialHabis, { wa: "6282222222222", pribadi: "6283333333333" });
await sql`UPDATE users SET percobaan_mulai = ${KINI - 5 * HARI} WHERE id = ${trialHabis.id}`;
const kuotaHabis = await akun("kuota@uji.id", "Eka");
await nomor(kuotaHabis, { wa: "6284444444444" });
await sql`UPDATE users SET percobaan_mulai = ${KINI - HARI}, kuota_habis_diberitahu = ${KINI - HARI} WHERE id = ${kuotaHabis.id}`;
const gagal = await akun("gagal@uji.id", "Fani");
await tagihan(gagal, "lunas", 20 * HARI);
await tagihan(gagal, "kedaluwarsa", 2 * HARI);
await sql`INSERT INTO percakapan(number_id, kunci, telepon, nama, terakhir_pada) VALUES (${cs}, 'k-fani', '6285555555555', 'Fani', ${KINI})`;
await sql`UPDATE users SET cs_kunci = 'k-fani' WHERE id = ${gagal.id}`;
const gagalLalu = await akun("gagal-lalu@uji.id", "Gita");
await tagihan(gagalLalu, "gagal", 3 * HARI);
await tagihan(gagalLalu, "lunas", 1 * HARI);
await langganan(gagalLalu, KINI - HARI, KINI + 29 * HARI, "Pro");
const mauHabis = await akun("mau@uji.id", "Hana");
await langganan(mauHabis, KINI - 25 * HARI, KINI + 3 * HARI, "Starter");
const pakethabis = await akun("lewat@uji.id", "Indra");
await langganan(pakethabis, KINI - 40 * HARI, KINI - 10 * HARI, "Bisnis");
await nomor(pakethabis, { wa: "6286666666666" });
const diblokir = await akun("blokir@uji.id", "Joko");
await sql`UPDATE users SET status = 'diblokir' WHERE id = ${diblokir.id}`;
const admin = await akun("admin@uji.id", "Rendy Admin", "admin");

const semua = async (opsi = {}) => (await C.daftarCrm({ batas: 100, ...opsi })).daftar;
const per = (daftar, u) => daftar.find((b) => b.id === u.id);

await cek("keadaan tiap akun mengikuti prioritas", async () => {
  const d = await semua();
  const harap = {
    [belumScan.id]: "belum_scan",
    [trial.id]: "trial",
    [trialHabis.id]: "trial_habis",
    [kuotaHabis.id]: "trial_habis",
    [gagal.id]: "gagal_bayar",
    [gagalLalu.id]: "berlangganan",
    [mauHabis.id]: "mau_habis",
    [pakethabis.id]: "paket_habis",
  };
  for (const [id, k] of Object.entries(harap)) assert.equal(d.find((b) => b.id === Number(id))?.keadaan, k, `akun ${id}`);
  assert.ok(!per(d, diblokir), "akun diblokir tidak tampil");
  assert.ok(!per(d, admin), "staf tidak tampil");
});

await cek("sumber nomor: chat CS > pribadi > di-scan; tanpa nomor = tanpa tautan", async () => {
  const d = await semua();
  assert.deepEqual([per(d, gagal).telepon, per(d, gagal).sumber], ["6285555555555", "chat_cs"]);
  assert.deepEqual([per(d, trialHabis).telepon, per(d, trialHabis).sumber], ["6283333333333", "pribadi"]);
  assert.deepEqual([per(d, trial).telepon, per(d, trial).sumber], ["6281111111111", "bot"]);
  assert.equal(per(d, belumScan).telepon, null);
  assert.equal(per(d, belumScan).urlWa, null);
  assert.equal(per(d, belumScan).terhubung, null);
  assert.equal(per(d, trial).terhubung, false, "tidak ada sesi WORKING di uji");
});

await cek("pesan sesuai keadaan & tautan wa.me berisi pesan itu", async () => {
  const d = await semua();
  const g = per(d, gagal);
  assert.match(g.pesan, /^Halo Fani, kami dari tim ChatGerCep/);
  assert.doesNotMatch(g.pesan, /\bsaya\b|Rendy/, "atas nama tim, tanpa nama staf");
  // Emoji/karakter khusus bisa tampil sebagai "�" di halaman wa.me: pesan hanya huruf, angka, tanda baca ASCII.
  for (const b of d) assert.match(b.pesan, /^[\x20-\x7E\n]+$/, `pesan akun ${b.id} berisi karakter non-ASCII`);
  assert.match(g.pesan, /pembayaran paket Pro Rp99\.000 tanggal .* belum berhasil karena sesi pembayaran sudah berakhir\./);
  assert.match(per(d, kuotaHabis).pesan, /selesai karena kuota balasan AI gratisnya sudah terpakai semua/);
  assert.match(per(d, trialHabis).pesan, /selesai karena masa trial berakhir pada /);
  assert.equal(g.urlWa, `https://wa.me/6285555555555?text=${encodeURIComponent(g.pesan)}`);
  assert.match(per(d, mauHabis).pesan, /paket Starter akan berakhir .*\(3 hari lagi\)/);
  assert.match(per(d, trialHabis).pesan, /AI di nomor \+6282222222222 sekarang berhenti/);
  assert.match(per(d, belumScan).pesan, /^Halo Budi,/);
  assert.match(per(d, belumScan).pesan, /belum disambungkan/);
  assert.match(per(d, pakethabis).pesan, /Paket Bisnis sudah berakhir sejak/);
  assert.match(per(d, trial).pesan, /masih berjalan sampai/);
  assert.match(per(d, gagalLalu).pesan, /Terima kasih sudah pakai paket Pro/);
});

await cek("hitungan per tab, saring keadaan, cari nama/email/nomor 08…", async () => {
  const j = await C.hitungCrm();
  assert.equal(j.semua, 8);
  assert.equal(j.trial_habis, 2);
  assert.equal(j.gagal_bayar, 1);
  assert.deepEqual((await semua({ keadaan: "trial_habis" })).map((b) => b.id).sort(), [trialHabis.id, kuotaHabis.id].sort());
  assert.deepEqual((await semua({ cari: "085555" })).map((b) => b.id), [gagal.id]);
  assert.deepEqual((await semua({ cari: "hana" })).map((b) => b.id), [mauHabis.id]);
  assert.equal((await C.hitungCrm({ cari: "lewat@" })).semua, 1);
});

await cek("urutan: yang punya nomor dulu (terbaru dulu), lalu tanpa nomor; kursor menelusuri semua tanpa dobel", async () => {
  const semuaUrut = await semua();
  const punya = semuaUrut.map((b) => b.telepon !== null);
  assert.equal(punya.indexOf(false), punya.filter(Boolean).length, "semua yang punya nomor di atas");
  for (const kel of [true, false]) {
    const ids = semuaUrut.filter((b) => (b.telepon !== null) === kel).map((b) => b.id);
    assert.deepEqual(ids, [...ids].sort((x, y) => y - x), "di dalam kelompok: terbaru dulu");
  }
  const dilihat = [];
  let kursor;
  for (let i = 0; i < 10; i++) {
    const h = await C.daftarCrm({ batas: 3, kursor });
    dilihat.push(...h.daftar.map((b) => b.id));
    if (!h.berikut) break;
    kursor = h.berikut;
  }
  assert.deepEqual(dilihat, semuaUrut.map((b) => b.id), "halaman demi halaman = urutan lengkap, tanpa dobel/terlewat");
  assert.equal(C.uraiKursorCrm("x; DROP"), null);
  assert.deepEqual(C.uraiKursorCrm("0.12"), { punya: 0, id: 12 });
});

await cek("catat dihubungi: tampil di baris, staf/akun tak dikenal diabaikan", async () => {
  assert.equal(await C.catatHubungi(admin.id, gagal.id, "gagal_bayar"), true);
  assert.equal(await C.catatHubungi(admin.id, admin.id, "trial"), false);
  assert.equal(await C.catatHubungi(admin.id, 999999, "trial"), false);
  const g = per(await semua(), gagal);
  assert.ok(g.hubungiPada >= KINI);
  assert.equal(g.hubungiOleh, "Rendy Admin");
});

await cek("pengaman: chat pertama dihitung per staf per hari, chat CS tidak dihitung", async () => {
  // gagal = tertaut chat CS (bukan chat pertama); trial & trialHabis = chat pertama.
  assert.equal(await C.pertamaHariIni(admin.id), 0);
  await C.catatHubungi(admin.id, trial.id, "trial");
  await C.catatHubungi(admin.id, trial.id, "trial"); // akun sama dua kali = 1
  await C.catatHubungi(admin.id, trialHabis.id, "trial_habis");
  assert.equal(await C.pertamaHariIni(admin.id), 2);
  const [r] = await sql`SELECT bool_or(pertama) AS p FROM crm_hubungi WHERE user_id = ${gagal.id}`;
  assert.equal(r.p, false, "akun dengan chat CS tertaut bukan chat pertama");
  // kemarin (WIB) tidak ikut dihitung
  await sql`INSERT INTO crm_hubungi(user_id, admin_id, keadaan, pertama, pada) VALUES (${kuotaHabis.id}, ${admin.id}, 'trial_habis', true, ${D.awalHariWib(KINI) - 60})`;
  assert.equal(await C.pertamaHariIni(admin.id), 2);
});

await cek("pengaman: batas harian (setelan) & status tombol", async () => {
  assert.equal(await C.batasPertama(), D.BATAS_PERTAMA_AWAL);
  await C.simpanBatasPertama(2);
  assert.equal(await C.batasPertama(), 2);
  await assert.rejects(C.simpanBatasPertama(-1), /Batas harus/);
  await assert.rejects(C.simpanBatasPertama(1.5), /Batas harus/);
  const d = await semua();
  const sisa = Math.max(0, (await C.batasPertama()) - (await C.pertamaHariIni(admin.id)));
  assert.equal(sisa, 0);
  assert.equal(D.statusTombol(per(d, trial), KINI, sisa), "jeda", "baru dihubungi = jeda");
  assert.equal(D.statusTombol(per(d, mauHabis), KINI, sisa), "tanpa");
  assert.equal(D.statusTombol(per(d, pakethabis), KINI, sisa), "batas", "chat pertama saat kuota habis");
  assert.equal(D.statusTombol(per(d, pakethabis), KINI, 1), "boleh");
  assert.equal(D.statusTombol({ telepon: "6281", sumber: "chat_cs", hubungiPada: null }, KINI, 0), "boleh", "chat CS tidak kena batas");
  assert.equal(D.statusTombol({ telepon: "6281", sumber: "bot", hubungiPada: KINI - 3 * HARI - 1 }, KINI, 5), "boleh", "jeda 3 hari lewat");
  assert.equal(D.awalHariWib(Date.UTC(2026, 11, 16, 17, 0, 0) / 1000), Date.UTC(2026, 11, 16, 17, 0, 0) / 1000, "00.00 WIB = 17.00 UTC");
});

await cek("teleponSah & namaSapaan", async () => {
  assert.equal(D.teleponSah("0812-3456-789"), "628123456789");
  assert.equal(D.teleponSah("+62 812 3456 789"), "628123456789");
  assert.equal(D.teleponSah("123"), null);
  assert.equal(D.namaSapaan(""), "Kak");
  assert.equal(D.namaSapaan("a@b.c"), "Kak");
  assert.match(D.pesanCrm({ keadaan: "trial", nama: "", paket: null, sampai: null, tagihanPada: null, daftarPada: KINI, nomorBot: null }, KINI), /^Halo Kak, kami dari tim/);
  assert.equal(D.sebutPaket("Paket Voucher"), "paket Voucher", "tanpa paket Paket");
  assert.equal(D.sebutPaket("Starter", true), "Paket Starter");
  assert.equal(D.sebutPaket(null), "paketnya");
});

await cek("3.000 akun: halaman & hitungan cepat", async () => {
  await sql`
    INSERT INTO users(email, nama, password_hash, created_at, percobaan_mulai)
    SELECT 'massal' || g || '@uji.id', 'Massal ' || g, 'x', ${KINI} - g, ${KINI} - (g % 6) * ${HARI} FROM generate_series(1, 3000) g`;
  await sql`
    INSERT INTO numbers(sesi, label, created_at, user_id, wa_id, last_connected_at)
    SELECT 'm-' || u.id, 'Toko', ${KINI}, u.id, '6289' || lpad(u.id::text, 9, '0'), ${KINI} FROM users u WHERE u.email LIKE 'massal%' AND u.id % 3 <> 0`;
  await sql`
    INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber)
    SELECT u.id, 'Starter', ${KINI} - 20 * ${HARI}, ${KINI} + (u.id % 30 - 10) * ${HARI}, 1, 1000, 'midtrans' FROM users u WHERE u.email LIKE 'massal%' AND u.id % 4 = 0`;
  await sql`ANALYZE`;
  const ukur = async (fn) => {
    await fn();
    const t = performance.now();
    for (let i = 0; i < 5; i++) await fn();
    return (performance.now() - t) / 5;
  };
  const halaman = await ukur(() => C.daftarCrm({}));
  const tab = await ukur(() => C.daftarCrm({ keadaan: "mau_habis" }));
  const hitung = await ukur(() => C.hitungCrm());
  console.log(`      halaman ${halaman.toFixed(1)} ms · tab mau_habis ${tab.toFixed(1)} ms · hitungan ${hitung.toFixed(1)} ms`);
  // Urutan "punya nomor dulu" butuh nomor tiap akun sebelum diurutkan: halaman pertama ~70 ms di 3.000 akun.
  assert.ok(halaman < 200 && tab < 200 && hitung < 250, "query CRM terlalu lambat");
});

assert.deepEqual(keluar, [], "tidak boleh ada panggilan jaringan keluar");
console.log(`\nCRM: ${lolos} uji lolos`);
await sql.end();
await pg.berhenti?.();
process.exit(0);

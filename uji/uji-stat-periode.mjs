// Uji statistik per periode di detail nomor (src/lib/periode-nomor.ts, stat-periode.ts): rentang hari ini / kemarin /
// 7 / 30 hari / bulan ini, pembanding periode sebelumnya, pelanggan chat berbeda per rentang (batas histori 30 hari),
// rentang custom (validasi), dan waktu query di nomor ramai. PostgreSQL 15 sungguhan.
// Pakai: node --import ./uji/loader.mjs uji/uji-stat-periode.mjs
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-stat-periode");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "kosong");
process.env.AUTH_SECRET = "s".repeat(48);
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);

const { db } = await lib("src/lib/db.ts");
const P = await lib("src/lib/periode-nomor.ts");
const S = await lib("src/lib/stat-periode.ts");
const sql = await db();

let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};

// Hari ini tetap supaya hasilnya pasti: Kamis 17 Des 2026 (WIB).
const HARI = "2026-12-17";
const [n] = await sql`INSERT INTO numbers(sesi, label, created_at) VALUES ('s-uji', 'Toko', 0) RETURNING id`;
const [lain] = await sql`INSERT INTO numbers(sesi, label, created_at) VALUES ('s-lain', 'Lain', 0) RETURNING id`;
// stats: masuk = 10 + i, dibalas = i untuk i hari lalu (0..70).
for (let i = 0; i <= 70; i++) await sql`INSERT INTO stats(number_id, tanggal, masuk, dibalas) VALUES (${n.id}, ${P.geserHari(HARI, -i)}, ${10 + i}, ${i})`;
await sql`INSERT INTO stats(number_id, tanggal, masuk, dibalas) VALUES (${lain.id}, ${HARI}, 999, 999)`;
const jumlah = (dari, sampai, k) => {
  let s = 0;
  for (let i = P.nomorHari(HARI) - P.nomorHari(sampai); i <= P.nomorHari(HARI) - P.nomorHari(dari); i++) s += k === "masuk" ? 10 + i : i;
  return s;
};
// Pesan pelanggan: chat A hari ini & kemarin, B 3 hari lalu (2 pesan), C 20 hari lalu, D 40 hari lalu (di luar histori),
// pesan bot (peran 1) tidak dihitung, chat nomor lain tidak dihitung.
const jam = (t, j = 10) => P.awalWib(t) + j * 3600;
const chat = async (nomor, kunci, pesan) => {
  const akhir = Math.max(...pesan.map((x) => x[1]));
  const [p] = await sql`INSERT INTO percakapan(number_id, kunci, terakhir_pada) VALUES (${nomor}, ${kunci}, ${akhir}) RETURNING id`;
  for (const [peran, waktu] of pesan) await sql`INSERT INTO pesan_chat(percakapan_id, peran, teks, waktu) VALUES (${p.id}, ${peran}, 'x', ${waktu})`;
};
await chat(n.id, "A", [[0, jam(HARI, 8)], [1, jam(HARI, 9)], [0, jam(P.geserHari(HARI, -1), 23)]]);
await chat(n.id, "B", [[0, jam(P.geserHari(HARI, -3))], [0, jam(P.geserHari(HARI, -3), 15)]]);
await chat(n.id, "C", [[0, jam(P.geserHari(HARI, -20))]]);
await chat(n.id, "D", [[0, jam(P.geserHari(HARI, -40))]]);
await chat(n.id, "E", [[1, jam(HARI)]]);
await chat(lain.id, "F", [[0, jam(HARI)]]);
// G: pelanggan 2 hari lalu dijawab admin dari HP (peran 2); H: pelanggan hari ini, chat spam, tidak dijawab.
await chat(n.id, "G", [[0, jam(P.geserHari(HARI, -2), 9)], [2, jam(P.geserHari(HARI, -2), 10)]]);
await chat(n.id, "H", [[0, jam(HARI, 7)]]);
await sql`UPDATE percakapan SET spam = 1 WHERE kunci = 'H'`;
// Prospek (penilaian minat terakhir AI): A hot hari ini, B warm 3 hari lalu, C cold 20 hari lalu, D hot 40 hari lalu,
// E hot tapi spam (tidak dihitung), F hot di nomor lain (tidak dihitung).
const minat = (kunci, m, hariLalu, spam = 0) =>
  sql`UPDATE percakapan SET prospek = 1, minat = ${m}, minat_pada = ${jam(P.geserHari(HARI, -hariLalu), 11)}, spam = ${spam} WHERE kunci = ${kunci}`;
await minat("A", 2, 0);
await minat("B", 1, 3);
await minat("C", 0, 20);
await minat("D", 2, 40);
await minat("E", 2, 0, 1);
await minat("F", 2, 0);
await sql`UPDATE percakapan SET terakhir_pada = GREATEST(terakhir_pada, minat_pada) WHERE minat_pada IS NOT NULL`;

await cek("rentang periode tetap & pembanding", async () => {
  assert.deepEqual(P.rentangTetap("hari", HARI), { dari: HARI, sampai: HARI });
  assert.deepEqual(P.rentangTetap("kemarin", HARI), { dari: "2026-12-16", sampai: "2026-12-16" });
  assert.deepEqual(P.rentangTetap("7", HARI), { dari: "2026-12-11", sampai: HARI });
  assert.deepEqual(P.rentangTetap("30", HARI), { dari: "2026-11-18", sampai: HARI });
  assert.deepEqual(P.rentangTetap("bulan", HARI), { dari: "2026-12-01", sampai: HARI });
  assert.deepEqual(P.rentangLalu({ dari: "2026-12-11", sampai: HARI }), { dari: "2026-12-04", sampai: "2026-12-10" });
  assert.deepEqual(P.rentangTetap("bulan", "2027-03-01"), { dari: "2027-03-01", sampai: "2027-03-01" });
  assert.equal(P.awalWib("2026-12-17"), Date.UTC(2026, 11, 16, 17) / 1000);
  assert.equal(P.teksRentang({ dari: "2026-12-11", sampai: HARI }), "11–17 Des 2026");
  assert.equal(P.teksRentang({ dari: "2026-11-28", sampai: "2026-12-04" }), "28 Nov – 4 Des 2026");
  assert.equal(P.teksPembanding("hari", { dari: HARI, sampai: HARI }), "kemarin");
  assert.equal(P.teksPembanding("7", P.rentangTetap("7", HARI)), "7 hari sebelumnya");
});

await cek("angka kelima periode tetap: masuk, dibalas, pembanding, deret, pelanggan", async () => {
  const a = await S.angkaPeriodeTetap(n.id, HARI);
  for (const p of P.PERIODE_TETAP) {
    const r = P.rentangTetap(p, HARI);
    const l = P.rentangLalu(r);
    assert.equal(a[p].masuk, jumlah(r.dari, r.sampai, "masuk"), `${p} masuk`);
    assert.equal(a[p].dibalas, jumlah(r.dari, r.sampai, "dibalas"), `${p} dibalas`);
    assert.equal(a[p].masukLalu, jumlah(l.dari, l.sampai, "masuk"), `${p} masuk lalu`);
  }
  assert.equal(a.hari.masuk, 10, "nomor lain tidak ikut");
  assert.equal(a.hari.deret.length, 7, "satu hari = deret 7 hari");
  assert.equal(a.kemarin.deret.at(-1).tanggal, "2026-12-16");
  assert.equal(a["30"].deret.length, 30);
  assert.deepEqual(
    Object.fromEntries(P.PERIODE_TETAP.map((p) => [p, a[p].pelanggan])),
    { hari: 2, kemarin: 1, "7": 4, "30": 5, bulan: 4 },
    "A, B, C, G, H; D di luar 30 hari; chat tanpa pesan pelanggan & nomor lain tidak dihitung",
  );
  assert.deepEqual(
    Object.fromEntries(P.PERIODE_TETAP.map((p) => [p, a[p].chat])),
    {
      hari: { ai: 1, admin: 0, belum: 1, disaring: 1 }, // A dijawab AI; H spam belum dijawab
      kemarin: { ai: 0, admin: 0, belum: 1, disaring: 0 }, // A kemarin 23.00 belum dijawab di hari itu
      "7": { ai: 1, admin: 1, belum: 2, disaring: 1 }, // A AI, G admin, B & H belum
      "30": { ai: 1, admin: 1, belum: 3, disaring: 1 }, // + C belum
      bulan: { ai: 1, admin: 1, belum: 2, disaring: 1 },
    },
    "chat per siapa yang menjawab",
  );
  assert.deepEqual(
    Object.fromEntries(P.PERIODE_TETAP.map((p) => [p, a[p].prospek])),
    {
      hari: { hot: 1, warm: 0, cold: 0 },
      kemarin: { hot: 0, warm: 0, cold: 0 },
      "7": { hot: 1, warm: 1, cold: 0 },
      "30": { hot: 1, warm: 1, cold: 1 },
      bulan: { hot: 1, warm: 1, cold: 0 },
    },
    "prospek hot/warm/cold per periode; spam & nomor lain tidak dihitung",
  );
});

await cek("rentang custom: validasi & angka; di luar histori chat = pelanggan null", async () => {
  assert.match(P.periksaCustom("2026-12-10", "2026-12-01", HARI), /sebelum/);
  assert.match(P.periksaCustom("2026-12-01", "2026-12-18", HARI), /lewat hari ini/);
  assert.match(P.periksaCustom("2025-01-01", HARI, HARI), /366 hari/);
  assert.match(P.periksaCustom("2026-02-30", HARI, HARI), /Pilih tanggal/);
  assert.match(P.periksaCustom("x", HARI, HARI, "en"), /Pick a start/);
  assert.equal(P.periksaCustom("2026-12-01", HARI, HARI), null);
  const c = await S.angkaRentang(n.id, { dari: "2026-12-14", sampai: "2026-12-16" }, HARI);
  assert.equal(c.masuk, jumlah("2026-12-14", "2026-12-16", "masuk"));
  assert.equal(c.pelanggan, 3, "A (kemarin), B (3 hari lalu), G (2 hari lalu)");
  assert.deepEqual(c.chat, { ai: 0, admin: 1, belum: 2, disaring: 0 });
  const tua = await S.angkaRentang(n.id, { dari: "2026-10-01", sampai: "2026-11-30" }, HARI);
  assert.equal(tua.pelanggan, null);
  assert.equal(tua.chat, null);
  assert.deepEqual((await S.angkaRentang(n.id, { dari: "2026-11-01", sampai: "2026-11-30" }, HARI)).prospek, { hot: 1, warm: 0, cold: 1 }, "prospek tetap terhitung di luar histori chat (D & C)");
  assert.equal(tua.masuk, jumlah("2026-10-08", "2026-11-30", "masuk"), "stats ada sejak 70 hari lalu");
  const satu = await S.angkaRentang(n.id, { dari: "2026-12-10", sampai: "2026-12-10" }, HARI);
  assert.equal(satu.deret.length, 7);
  assert.equal(satu.deret[0].masuk, 10 + 13, "deret 7 hari terisi dari stats");
});

await cek("nomor ramai (30 hari x 2.000 pesan pelanggan/hari): semua periode cepat", async () => {
  const [r] = await sql`INSERT INTO numbers(sesi, label, created_at) VALUES ('s-ramai', 'Ramai', 0) RETURNING id`;
  await sql`
    INSERT INTO percakapan(number_id, kunci, terakhir_pada)
    SELECT ${r.id}, 'r' || g, ${jam(HARI)} FROM generate_series(1, 3000) g`;
  await sql`
    INSERT INTO pesan_chat(percakapan_id, peran, teks, waktu)
    SELECT p.id, (g % 3 = 0)::int, 'x', ${jam(HARI, 0)} - (g % 30) * 86400 + (g % 80000)
      FROM generate_series(1, 60000) g JOIN percakapan p ON p.kunci = 'r' || (1 + g % 3000)`;
  await sql`
    INSERT INTO stats(number_id, tanggal, masuk, dibalas)
    SELECT ${r.id}, (${HARI}::date - g), 2000, 1900 FROM generate_series(0, 400) g`;
  await sql`ANALYZE`;
  const ukur = async (fn) => {
    await fn();
    const t = performance.now();
    for (let i = 0; i < 5; i++) await fn();
    return (performance.now() - t) / 5;
  };
  const tetap = await ukur(() => S.angkaPeriodeTetap(r.id, HARI));
  const custom = await ukur(() => S.angkaRentang(r.id, { dari: "2026-12-01", sampai: HARI }, HARI));
  const setahun = await ukur(() => S.angkaRentang(r.id, { dari: "2025-12-17", sampai: HARI }, HARI));
  console.log(`      5 periode tetap ${tetap.toFixed(1)} ms · custom 17 hari ${custom.toFixed(1)} ms · custom 366 hari ${setahun.toFixed(1)} ms`);
  assert.ok(tetap < 250 && custom < 250 && setahun < 100, "query periode terlalu lambat");
});

console.log(`\nStatistik periode nomor: ${lolos} uji lolos`);
await sql.end();
await pg.berhenti?.();
process.exit(0);

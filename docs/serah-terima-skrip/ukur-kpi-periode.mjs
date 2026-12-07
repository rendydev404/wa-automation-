// Ukur kpiAdmin per periode di PostgreSQL sementara berisi data sebesar produksi (bukan database produksi), dengan dan
// tanpa indeks baru, plus EXPLAIN (ANALYZE, BUFFERS) query pendapatan.
// Pakai dari akar proyek: node --import ./uji/loader.mjs docs/serah-terima-skrip/ukur-kpi-periode.mjs
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const { mulaiPg } = await import(pathToFileURL(path.join(akar, "uji/pg-lokal.mjs")).href);
const pg = await mulaiPg({ dir: path.join(os.tmpdir(), "wa-ukur-kpi"), sementara: true });
process.env.DATABASE_URL = pg.url;
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db, sekarang } = await lib("src/lib/db.ts");
const K = await lib("src/lib/kpi.ts");
const sql = await db();
const kini = sekarang();
const HARI = 86400;
const N_USER = 20000, N_TRX = 300000, N_AI = 2000000, N_STAT_HARI = 730;
console.log(`isi data: ${N_USER} akun, ${N_TRX} transaksi, ${N_AI} ai_pakai, stats ${N_STAT_HARI} hari x 500 nomor`);
await sql`INSERT INTO users(email, nama, password_hash, created_at)
  SELECT 'u' || g || '@ukur.test', 'U' || g, 'x', ${kini} - (random() * 730 * 86400)::bigint FROM generate_series(1, ${N_USER}) g`;
await sql`INSERT INTO numbers(label, user_id, created_at, sesi) SELECT 'N' || g, 1 + (g % ${N_USER}), ${kini}, 'ukur-' || g FROM generate_series(1, 500) g`;
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber)
  SELECT 1 + (g % ${N_USER}), 'Bisnis', m, m + 30 * 86400, 3, 8000, 'midtrans' FROM (SELECT g, ${kini} - (random() * 730 * 86400)::bigint AS m FROM generate_series(1, 60000) g) x`;
await sql`INSERT INTO transaksi(order_id, user_id, nama_paket, jumlah, status, dibuat, dibayar, metode, langganan_id)
  SELECT 'UK-' || g, 1 + (g % ${N_USER}), 'Bisnis', CASE WHEN g % 20 = 0 THEN 1 ELSE 99000 + (g % 5) * 50000 END,
         CASE WHEN g % 3 = 0 THEN 'gagal' ELSE 'lunas' END, t, CASE WHEN g % 3 = 0 THEN NULL ELSE t END,
         CASE WHEN g % 7 = 0 THEN 'voucher' ELSE 'qris' END, CASE WHEN g <= 60000 THEN g END
    FROM (SELECT g, ${kini} - (random() * 730 * 86400)::bigint AS t FROM generate_series(1, ${N_TRX}) g) x`;
await sql`INSERT INTO ai_pakai(number_id, waktu, penyedia, model, biaya_usd, ms)
  SELECT 1 + (g % 500), ${kini} - ((${N_AI} - g)::bigint * 730 * 86400 / ${N_AI}), 'hermes', 'm', 0.001, 100 FROM generate_series(1, ${N_AI}) g`;
await sql`INSERT INTO stats(number_id, tanggal, masuk, dibalas)
  SELECT n, (now() AT TIME ZONE 'Asia/Jakarta')::date - d, 20, 10 FROM generate_series(1, 500) n, generate_series(0, ${N_STAT_HARI - 1}) d ON CONFLICT DO NOTHING`;
await sql`VACUUM ANALYZE`;

const median = async (f) => {
  const t = [];
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    await f();
    t.push(performance.now() - t0);
  }
  return t.sort((x, y) => x - y)[2].toFixed(1);
};
async function ukur(judul) {
  console.log(`
== ${judul}`);
  for (const p of ["semua", "7", "30", "90", "bulan", "tahun"]) {
    const dingin = await median(async () => { K.lupakanCacheKpi(); await K.kpiAdmin(p); });
    await K.kpiAdmin(p);
    const hangat = await median(() => K.kpiAdmin(p));
    console.log(`  kpiAdmin(${p.padEnd(5)}): tanpa cache ${dingin} ms | dengan cache ${hangat} ms`);
  }
  // Ringkasan admin mengirim keenam periode sekaligus (pindah periode di browser tanpa server).
  const semuaDingin = await median(async () => { K.lupakanCacheKpi(); await K.kpiAdminSemuaPeriode(); });
  await K.kpiAdminSemuaPeriode();
  const semuaHangat = await median(() => K.kpiAdminSemuaPeriode());
  console.log(`  kpiAdminSemuaPeriode (6 periode): tanpa cache ${semuaDingin} ms | dengan cache ${semuaHangat} ms`);
  // Transaksi/langganan berubah (checkout, bayar, refund): hanya rekap ringan (transaksi/users/langganan) dihitung
  // ulang; rekap ai_pakai/stats (jutaan baris) tetap. Disimulasikan dengan membuang rekap ringan saja.
  const ringan = await median(async () => { globalThis.__kpiRekap.ringan = undefined; await K.kpiAdminSemuaPeriode(); });
  console.log(`  setelah transaksi/langganan berubah (rekap ringan dihitung ulang, 6 periode): ${ringan} ms`);
  // Hari berganti: rekap berat cukup membaca 2 hari terakhir (disimulasikan dengan memundurkan hari rekap 1 hari).
  const ganti = await median(async () => {
    const r = globalThis.__kpiRekap.berat;
    r.hariIni -= 86400;
    await K.kpiAdminSemuaPeriode();
  });
  console.log(`  hari berganti (rekap berat bertahap, 6 periode): ${ganti} ms`);
  // Data baru hari ini (transaksi + balasan AI) saat cache hangat: hanya bagian hari ini yang dibaca ulang.
  await K.kpiAdmin("semua");
  await sql`INSERT INTO ai_pakai(number_id, waktu, penyedia, model, biaya_usd, ms) VALUES (1, ${sekarang()}, 'h', 'm', 0.001, 100)`;
  const t0 = performance.now();
  await K.kpiAdmin("semua");
  console.log(`  setelah balasan AI baru (cache tetap dipakai): ${(performance.now() - t0).toFixed(1)} ms · cache kena/meleset ${JSON.stringify(K.statistikCacheKpi())}`);
}
await ukur("Data skala produksi x15, dengan indeks baru");
await sql.end();
await pg.berhenti();
process.exit(0);

import "server-only";
import { db, sekarang } from "./db";
import { PILIHAN_PERIODE, type Periode } from "./periode";

/**
 * Angka KPI untuk Ringkasan panel admin, dihitung langsung dari data (tanpa tabel ringkasan terpisah). Periode dipilih
 * admin (bawaan: semua waktu); periode berbatas dibandingkan dengan rentang sama panjang tepat sebelumnya. Tanggal
 * dikelompokkan menurut WIB, sama dengan cara stats menyimpan tanggal. Status sambungan nomor (memori proses WhatsApp)
 * dibaca di halaman, bukan di sini. Semua agregasi di PostgreSQL lewat indeks (transaksi_lunas_dibayar_idx dkk.).
 */

const HARI = 86400;
const WIB = 7 * 3600;
/** Panjang grafik aktivitas harian (selalu 14 hari terakhir, apa pun periodenya). */
export const HARI_GRAFIK = 14;
/** Batas titik deret harian untuk sparkline "semua waktu" (lebih lama dari ini cukup diringkas di angka total). */
const MAKS_HARI_DERET = 730;
/** Titik maksimal deret pelanggan berbayar (sparkline cukup segini; periode panjang dicuplik). */
const TITIK_SPARKLINE = 60;

export { PILIHAN_PERIODE, bacaPeriode, labelPeriode, type Periode } from "./periode";

export interface DeretHari {
  tanggal: string; // YYYY-MM-DD WIB
  nilai: number;
}

export interface KpiAdmin {
  periode: Periode;
  /** Ada pembanding periode sebelumnya (semua waktu = tidak). */
  banding: boolean;
  /** Aktivitas pesan HARI_GRAFIK hari terakhir (untuk grafik batang), terlama dulu. */
  aktivitas: { tanggal: string; masuk: number; dibalas: number }[];
  /** Hari-hari periode (YYYY-MM-DD WIB, terlama dulu); hari terakhir = hari ini. */
  hari: string[];
  /**
   * Uang masuk = transaksi lunas bernilai >= MIN_TUNAI (Midtrans, iPaymu, voucher berbayar, pembayaran dicatat admin).
   * `voucher` = bagian dari kini yang berasal dari voucher; `simbolis` = transaksi lunas di bawah MIN_TUNAI (paket gratis
   * yang dicatat Rp1, voucher gratis, tes) yang TIDAK dihitung.
   */
  pendapatan: { kini: number; lalu: number; transaksi: number; voucher: number; transaksiVoucher: number; simbolis: number; harian: DeretHari[] };
  /**
   * Akun pengguna dengan langganan aktif HASIL PEMBAYARAN (langganan tertaut transaksi lunas >= MIN_TUNAI): sekarang,
   * 30 hari lalu, per hari. `gratis` = akun lain yang langganannya aktif tanpa pembayaran (dari admin, voucher gratis, tes).
   */
  berbayar: { kini: number; lalu: number; gratis: number; harian: DeretHari[]; perPaket: { nama: string; jumlah: number }[] };
  balasan: { kini: number; lalu: number; masuk: number; harian: { tanggal: string; masuk: number; dibalas: number }[] };
  biayaAiUsd: { kini: number; lalu: number };
  akun: { total: number; pengguna: number; aktif: number; diblokir: number; admin: number; baruKini: number; baruLalu: number };
  /** Pembayaran Midtrans yang dibuat 7 hari terakhir dan belum lunas. */
  menunggu: { jumlah: number; nilai: number };
  /** Langganan yang berakhir dalam 7 hari (belum diperpanjang). */
  berakhir: { userId: number; email: string; paket: string; sampai: number }[];
  /** Langganan aktif yang sudah memakai >= 80% kuota balasan. */
  kuotaMenipis: { userId: number; email: string; paket: string; terpakai: number; kuota: number }[];
  nomor: { total: number; tertaut: { sesi: string; label: string; userId: number; email: string }[] };
}

/** Kunci tanggal WIB `n` hari terakhir yang berakhir di `kini` (terlama dulu). */
function tanggalTerakhir(kini: number, n: number): string[] {
  const wib = (t: number) => new Date((t + WIB) * 1000).toISOString().slice(0, 10);
  return Array.from({ length: n }, (_, i) => wib(kini - (n - 1 - i) * HARI));
}

/**
 * Deret dari titik cuplikan (dihitung mundur dari hari ini tiap `langkah` hari): hari tanpa titik memakai nilai titik
 * cuplikan terdekat sebelumnya, supaya panjang & urutan tetap sama dengan `hari`. Langkah 1 = sama dengan isiDeret.
 */
function isiCuplik(hari: string[], baris: { tanggal: string; nilai: number }[], langkah: number): DeretHari[] {
  const per = new Map(baris.map((b) => [b.tanggal, Number(b.nilai)]));
  let terakhir = 0;
  return hari.map((t, i) => {
    if ((hari.length - 1 - i) % langkah === 0) terakhir = per.get(t) ?? 0;
    return { tanggal: t, nilai: terakhir };
  });
}

/** Batas transaksi yang dihitung sebagai uang masuk: paket gratis dari admin, voucher gratis, dan tes dicatat Rp1. */
export const MIN_TUNAI = 1000;

const tglWib = (t: number) => new Date((t + WIB) * 1000).toISOString().slice(0, 10);

/** Awal hari (00.00 WIB) yang memuat detik `t`. */
const awalHariWib = (t: number) => Math.floor((t + WIB) / HARI) * HARI - WIB;

/**
 * Rentang hari penuh menurut WIB: [awal, hari ini] periode ini dan [awalLalu, awal) sebagai pembanding sama panjang.
 * "N hari" = hari ini + N-1 hari sebelumnya. Batasnya tetap sepanjang hari, jadi bagian sebelum hari ini bisa di-cache.
 * Semua waktu = awal 0 tanpa pembanding (angka "lalu" selalu 0 dan tidak ditampilkan).
 */
function rentang(p: Periode, hariIni: number): { awal: number; awalLalu: number; banding: boolean } {
  if (p === "semua") return { awal: 0, awalLalu: 0, banding: false };
  let awal: number;
  if (p === "bulan" || p === "tahun") {
    const w = new Date((hariIni + WIB) * 1000);
    awal = Date.UTC(w.getUTCFullYear(), p === "bulan" ? w.getUTCMonth() : 0, 1) / 1000 - WIB;
  } else awal = hariIni - (Number(p) - 1) * HARI;
  return { awal, awalLalu: awal - (hariIni + HARI - awal), banding: true };
}

// ---------------------------------------------------------------------------------------------------------------------
// Smart cache. Angka KPI dipecah dua:
//   - LAMPAU  = semua yang terjadi sebelum 00.00 WIB hari ini. Disimpan di memori proses sebagai REKAP HARIAN (satu
//               baris per hari: pendapatan, biaya AI, pesan/balasan, pendaftar, pelanggan berbayar pukul 00.00) yang
//               dipakai bersama SEMUA periode: angka tiap periode tinggal dijumlah dari rekap di memori (< 1 ms), jadi
//               keenam periode cukup satu kali hitung, bukan enam.
//   - HARI INI = data sejak 00.00 WIB + keadaan sekarang (pelanggan aktif, tagihan, nomor). Selalu diambil langsung,
//               query kecil lewat indeks, jadi data baru langsung terlihat tanpa menghitung ulang semuanya.
// Rekap dibagi dua kelompok dengan penjaga masing-masing (penghitung perubahan baris PostgreSQL, pg_stat_user_tables,
// < 1 ms), supaya perubahan di satu kelompok tidak membuang kelompok lain:
//   - BERAT  (ai_pakai, stats: jutaan baris). Hanya hapus yang mengubah masa lalu (sisipan/upsert berjalan terus tetapi
//             hanya menyentuh hari ini). Saat hari berganti cukup hari yang baru lewat yang dibaca (bertahap), bukan
//             seluruh sejarah. Penjaga umur CACHE_BERAT_MAKS_DTK.
//   - RINGAN (transaksi, users, langganan: ribuan baris lewat indeks). Sisip/ubah/hapus transaksi & langganan,
//             sisip/hapus users (bukan ubah: login terakhir sering berubah). Dihitung ulang penuh. Penjaga umur
//             CACHE_MAKS_DTK.
// ---------------------------------------------------------------------------------------------------------------------

const CACHE_MAKS_DTK = 15 * 60;
const CACHE_BERAT_MAKS_DTK = 6 * 3600;
/** Titik pelanggan berbayar yang disimpan (pukul 00.00 WIB, mundur dari hari ini): cukup untuk deret 730 hari. */
const TITIK_BAYAR = MAKS_HARI_DERET + 1;

type Sql = Awaited<ReturnType<typeof db>>;

interface RekapBerat {
  sidik: string;
  dibuat: number;
  /** Rekap mencakup hari-hari sebelum hariIni ini. */
  hariIni: number;
  biaya: Map<string, number>;
  stat: Map<string, { masuk: number; dibalas: number }>;
}

interface RekapRingan {
  sidik: string;
  dibuat: number;
  hariIni: number;
  /** Transaksi lunas per hari: uang masuk (>= MIN_TUNAI), bagian voucher, dan transaksi simbolis (< MIN_TUNAI). */
  pend: Map<string, { nilai: number; n: number; voucher: number; nVoucher: number; simbolis: number }>;
  baru: Map<string, number>;
  /** Pelanggan berbayar pukul 00.00 WIB tanggal tsb (indeks k = hari ke-k mundur dari hari ini). */
  bayar: number[];
}

/** Data lampau satu periode, dijumlah dari rekap (bentuk sama dengan sebelum rekap harian, dipakai gabung()). */
interface Lampau {
  pend: { kini: number; lalu: number; n: number; voucher: number; nVoucher: number; simbolis: number };
  pendHarian: Map<string, number>;
  biaya: { kini: number; lalu: number };
  stat: { dibalas: number; dibalasLalu: number; masuk: number };
  statHarian: Map<string, { masuk: number; dibalas: number }>;
  akun: { baruKini: number; baruLalu: number };
  bayarLalu: number;
  bayarHarian: Map<string, number>;
}

const gc = globalThis as unknown as {
  __kpiRekap?: { berat?: RekapBerat; ringan?: RekapRingan; janjiBerat?: Promise<RekapBerat>; janjiRingan?: Promise<RekapRingan> };
  __kpiStat?: { hit: number; miss: number };
};
const rekap = (gc.__kpiRekap ??= {});
const statCache = (gc.__kpiStat ??= { hit: 0, miss: 0 });

/** Buang cache KPI (uji, atau setelah perubahan data lama yang perlu langsung terlihat). */
export function lupakanCacheKpi(): void {
  rekap.berat = rekap.ringan = undefined;
}

/** Jumlah cache kena/meleset sejak proses mulai (untuk pengukuran). */
export function statistikCacheKpi(): { hit: number; miss: number } {
  return { ...statCache };
}

/** Sidik perubahan masa lalu kedua kelompok rekap, satu query ke pg_stat_user_tables. */
async function sidikLampau(sql: Sql): Promise<{ berat: string; ringan: string }> {
  const [r] = await sql<{ berat: string; ringan: string }[]>`
    SELECT COALESCE(SUM(n_tup_del) FILTER (WHERE relname IN ('ai_pakai', 'stats', 'numbers')), 0)::text AS berat,
           COALESCE(SUM(CASE WHEN relname IN ('transaksi', 'langganan') THEN n_tup_ins + n_tup_upd + n_tup_del
                             WHEN relname = 'users' THEN n_tup_ins + n_tup_del END), 0)::text AS ringan
      FROM pg_stat_user_tables
     WHERE schemaname = current_schema() AND relname IN ('transaksi', 'langganan', 'users', 'ai_pakai', 'stats', 'numbers')`;
  return r;
}

/** Tanggal WIB dari nomor hari WIB (floor((detik + WIB) / HARI)). */
const tglIndeks = (i: number) => new Date(i * HARI * 1000).toISOString().slice(0, 10);

/**
 * Biaya AI & pesan per hari dalam [dari, sampai). Dikelompokkan per nomor hari (aritmetika bilangan bulat, bukan
 * to_char per baris), tanggalnya dibentuk di sini.
 */
async function bacaBerat(sql: Sql, dari: number, sampai: number) {
  const [biaya, stat] = await Promise.all([
    sql<{ h: number; nilai: number }[]>`
      SELECT ((waktu + ${WIB}) / ${HARI})::int AS h, SUM(biaya_usd)::float8 AS nilai
        FROM ai_pakai WHERE waktu >= ${dari} AND waktu < ${sampai} GROUP BY 1`,
    sql<{ tanggal: string; masuk: number; dibalas: number }[]>`
      SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, SUM(masuk)::int AS masuk, SUM(dibalas)::int AS dibalas
        FROM stats WHERE tanggal >= ${tglWib(dari)}::date AND tanggal < ${tglWib(sampai)}::date GROUP BY tanggal`,
  ]);
  return {
    biaya: new Map(biaya.map((b) => [tglIndeks(b.h), b.nilai])),
    stat: new Map(stat.map((s) => [s.tanggal, { masuk: s.masuk, dibalas: s.dibalas }])),
  };
}

async function rekapBerat(sql: Sql, hariIni: number, sidik: string, kini: number): Promise<RekapBerat> {
  const lama = rekap.berat;
  if (lama && lama.sidik === sidik && kini - lama.dibuat <= CACHE_BERAT_MAKS_DTK) {
    if (lama.hariIni === hariIni) return (statCache.hit++, lama);
    // Hari berganti: baca hari-hari yang baru lewat saja (plus satu hari sebelumnya, untuk tulisan yang terlambat
    // masuk sekitar tengah malam), sisanya tetap dari rekap.
    if (lama.hariIni < hariIni) {
      statCache.miss++;
      const baru = await bacaBerat(sql, lama.hariIni - HARI, hariIni);
      const hapus = tglWib(lama.hariIni - HARI);
      const biaya = new Map([...lama.biaya].filter(([t]) => t < hapus));
      const stat = new Map([...lama.stat].filter(([t]) => t < hapus));
      for (const [t, v] of baru.biaya) biaya.set(t, v);
      for (const [t, v] of baru.stat) stat.set(t, v);
      return (rekap.berat = { sidik, dibuat: lama.dibuat, hariIni, biaya, stat });
    }
  }
  statCache.miss++;
  return (rekap.berat = { sidik, dibuat: kini, hariIni, ...(await bacaBerat(sql, 0, hariIni)) });
}

async function rekapRingan(sql: Sql, hariIni: number, sidik: string, kini: number): Promise<RekapRingan> {
  const lama = rekap.ringan;
  if (lama && lama.sidik === sidik && lama.hariIni === hariIni && kini - lama.dibuat <= CACHE_MAKS_DTK) return (statCache.hit++, lama);
  statCache.miss++;
  const tAwal = hariIni - (TITIK_BAYAR - 1) * HARI;
  const [pend, baru, bayar] = await Promise.all([
    // Index-only scan transaksi_lunas_dibayar_idx (dibayar INCLUDE jumlah, metode).
    sql<{ h: number; nilai: string; n: number; voucher: string; n_voucher: number; simbolis: number }[]>`
      SELECT ((dibayar + ${WIB}) / ${HARI})::int AS h,
             COALESCE(SUM(jumlah) FILTER (WHERE jumlah >= ${MIN_TUNAI}), 0)::bigint AS nilai,
             COUNT(*) FILTER (WHERE jumlah >= ${MIN_TUNAI})::int AS n,
             COALESCE(SUM(jumlah) FILTER (WHERE jumlah >= ${MIN_TUNAI} AND metode = 'voucher'), 0)::bigint AS voucher,
             COUNT(*) FILTER (WHERE jumlah >= ${MIN_TUNAI} AND metode = 'voucher')::int AS n_voucher,
             COUNT(*) FILTER (WHERE jumlah < ${MIN_TUNAI})::int AS simbolis
        FROM transaksi WHERE status = 'lunas' AND dibayar >= 0 AND dibayar < ${hariIni} GROUP BY 1`,
    sql<{ h: number; n: number }[]>`
      SELECT ((created_at + ${WIB}) / ${HARI})::int AS h, COUNT(*)::int AS n FROM users WHERE created_at < ${hariIni} GROUP BY 1`,
    // Pelanggan berbayar (akun pengguna dengan langganan tertaut transaksi lunas >= MIN_TUNAI) tepat pukul 00.00 WIB
    // tiap hari, TITIK_BAYAR hari mundur, dalam satu lintasan (sweep): rentang langganan tiap akun digabung dulu
    // (yang bertumpuk/bersambung jadi satu, supaya akun dihitung sekali), lalu tiap awal (+1) dan akhir (-1) rentang
    // dimasukkan ke ember hari; jumlah kumulatif ember = jumlah akun aktif di titik itu. O(n log n), bukan titik x n.
    sql<{ k: number; nilai: number }[]>`
      WITH lb AS (
        SELECT l.user_id, l.mulai, l.sampai FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
         WHERE l.sampai > ${tAwal} AND l.mulai <= ${hariIni} AND l.sampai > l.mulai
           AND EXISTS (SELECT 1 FROM transaksi x WHERE x.langganan_id = l.id AND x.status = 'lunas' AND x.jumlah >= ${MIN_TUNAI})),
      urut AS (
        SELECT user_id, mulai, sampai,
               MAX(sampai) OVER (PARTITION BY user_id ORDER BY mulai, sampai ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING) AS maks
          FROM lb),
      pulau AS (
        SELECT user_id, mulai, sampai, SUM((maks IS NULL OR mulai > maks)::int) OVER (PARTITION BY user_id ORDER BY mulai, sampai) AS g FROM urut),
      rentang AS (SELECT MIN(mulai) AS mulai, MAX(sampai) AS sampai FROM pulau GROUP BY user_id, g),
      ember AS (
        SELECT b, SUM(d)::int AS d FROM (
          SELECT LEAST(${TITIK_BAYAR - 1}, (${hariIni} - mulai) / ${HARI})::int AS b, 1 AS d FROM rentang
          UNION ALL
          SELECT LEAST(${TITIK_BAYAR - 1}, (${hariIni} - sampai) / ${HARI})::int, -1 FROM rentang WHERE sampai <= ${hariIni}) e
         GROUP BY b)
      SELECT k, (SUM(COALESCE(e.d, 0)) OVER (ORDER BY k DESC))::int AS nilai
        FROM generate_series(0, ${TITIK_BAYAR - 1}) AS k LEFT JOIN ember e ON e.b = k`,
  ]);
  const titik = new Array<number>(TITIK_BAYAR).fill(0);
  for (const b of bayar) titik[b.k] = b.nilai;
  return (rekap.ringan = {
    sidik,
    dibuat: kini,
    hariIni,
    pend: new Map(
      pend.map((p) => [tglIndeks(p.h), { nilai: Number(p.nilai), n: p.n, voucher: Number(p.voucher), nVoucher: p.n_voucher, simbolis: p.simbolis }]),
    ),
    baru: new Map(baru.map((b) => [tglIndeks(b.h), b.n])),
    bayar: titik,
  });
}

/** Satu permintaan pada satu waktu per kelompok rekap (permintaan bersamaan saat cache dingin menunggu hasil yang sama). */
function sekali<T>(kunci: "janjiBerat" | "janjiRingan", buat: () => Promise<T>): Promise<T> {
  const ada = rekap[kunci] as Promise<T> | undefined;
  if (ada) return ada;
  const j = buat().finally(() => (rekap[kunci] = undefined));
  (rekap as Record<string, unknown>)[kunci] = j;
  return j;
}

/** Jumlahkan rekap untuk satu periode: [awal, hari ini) dan pembanding [awalLalu, awal). */
function potong(B: RekapBerat, R: RekapRingan, o: { hariIni: number; awal: number; awalLalu: number; banding: boolean; hari: string[] }): Lampau {
  const { hariIni, awal, awalLalu, banding, hari } = o;
  const tAwal = tglWib(awal);
  const tLalu = tglWib(awalLalu);
  const semua = !banding; // semua waktu: awal 0, tanpa pembanding
  const masuk = (t: string) => semua || t >= tAwal;
  const lalu = (t: string) => banding && t >= tLalu && t < tAwal;

  const pend = { kini: 0, lalu: 0, n: 0, voucher: 0, nVoucher: 0, simbolis: 0 };
  for (const [t, p] of R.pend) {
    if (masuk(t)) {
      pend.kini += p.nilai;
      pend.n += p.n;
      pend.voucher += p.voucher;
      pend.nVoucher += p.nVoucher;
      pend.simbolis += p.simbolis;
    } else if (lalu(t)) pend.lalu += p.nilai;
  }
  const biaya = { kini: 0, lalu: 0 };
  for (const [t, v] of B.biaya) if (masuk(t)) biaya.kini += v;
  else if (lalu(t)) biaya.lalu += v;
  const stat = { dibalas: 0, dibalasLalu: 0, masuk: 0 };
  for (const [t, s] of B.stat) {
    if (masuk(t)) {
      stat.dibalas += s.dibalas;
      stat.masuk += s.masuk;
    } else if (lalu(t)) stat.dibalasLalu += s.dibalas;
  }
  const akun = { baruKini: 0, baruLalu: 0 };
  for (const [t, n] of R.baru) if (masuk(t)) akun.baruKini += n;
  else if (lalu(t)) akun.baruLalu += n;

  // Deret: hari periode sebelum hari ini. Pelanggan berbayar "akhir hari d" = titik 00.00 hari berikutnya.
  const pendHarian = new Map<string, number>();
  const statHarian = new Map<string, { masuk: number; dibalas: number }>();
  const bayarHarian = new Map<string, number>();
  const tHariIni = tglWib(hariIni);
  for (let i = 0; i < hari.length; i++) {
    const t = hari[i];
    if (t >= tHariIni) continue;
    const p = R.pend.get(t);
    if (p) pendHarian.set(t, p.nilai);
    const s = B.stat.get(t);
    if (s) statHarian.set(t, s);
    const k = hari.length - 2 - i; // hari[len-1] = hari ini; akhir hari[len-2] = 00.00 hari ini = titik 0
    if (k < TITIK_BAYAR) bayarHarian.set(t, R.bayar[k]);
  }
  // Grafik aktivitas 14 hari bisa lebih panjang dari deret periode pendek (7 hari).
  for (let d = 1; d < HARI_GRAFIK; d++) {
    const t = tglWib(hariIni - d * HARI);
    const s = B.stat.get(t);
    if (s) statHarian.set(t, s);
  }
  const kLalu = Math.round((hariIni - awal) / HARI);
  return {
    pend,
    pendHarian,
    biaya,
    stat,
    statHarian,
    akun,
    bayarLalu: banding && kLalu < TITIK_BAYAR ? R.bayar[kLalu] : 0,
    bayarHarian,
  };
}

/** Data hari ini + keadaan sekarang: tidak bergantung periode, jadi cukup diambil sekali per tampilan Ringkasan. */
async function ambilSekarang(sql: Awaited<ReturnType<typeof db>>, kini: number, hariIni: number) {
  const tglHariIni = tglWib(hariIni);
  // Selalu langsung dari database (query kecil lewat indeks).
  const [pend, biaya, stat, bayar, perPaket, akun, tunggu, berakhir, menipis, nomor] = await Promise.all([
    sql<{ kini: string; n: number; voucher: string; n_voucher: number; n_simbolis: number }[]>`
      SELECT COALESCE(SUM(jumlah) FILTER (WHERE jumlah >= ${MIN_TUNAI}), 0)::bigint AS kini,
             COUNT(*) FILTER (WHERE jumlah >= ${MIN_TUNAI})::int AS n,
             COALESCE(SUM(jumlah) FILTER (WHERE jumlah >= ${MIN_TUNAI} AND metode = 'voucher'), 0)::bigint AS voucher,
             COUNT(*) FILTER (WHERE jumlah >= ${MIN_TUNAI} AND metode = 'voucher')::int AS n_voucher,
             COUNT(*) FILTER (WHERE jumlah < ${MIN_TUNAI})::int AS n_simbolis
        FROM transaksi WHERE status = 'lunas' AND dibayar >= ${hariIni}`,
    sql<{ kini: number }[]>`SELECT COALESCE(SUM(biaya_usd), 0)::float8 AS kini FROM ai_pakai WHERE waktu >= ${hariIni}`,
    sql<{ masuk: number; dibalas: number }[]>`
      SELECT COALESCE(SUM(masuk), 0)::int AS masuk, COALESCE(SUM(dibalas), 0)::int AS dibalas FROM stats WHERE tanggal = ${tglHariIni}::date`,
    // Langganan "dibayar" = tertaut transaksi lunas >= MIN_TUNAI (transaksi.langganan_id diisi saat paket diaktifkan:
    // Midtrans/iPaymu, voucher, dan pembayaran yang dicatat admin). Paket gratis dari admin tidak punya transaksi itu.
    sql<{ kini: number; aktif: number }[]>`
      SELECT COUNT(DISTINCT l.user_id) FILTER (WHERE b.dibayar)::int AS kini, COUNT(DISTINCT l.user_id)::int AS aktif
        FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
        CROSS JOIN LATERAL (
          SELECT EXISTS (SELECT 1 FROM transaksi t WHERE t.langganan_id = l.id AND t.status = 'lunas' AND t.jumlah >= ${MIN_TUNAI}) AS dibayar) b
       WHERE l.mulai <= ${kini} AND l.sampai > ${kini}`,
    sql<{ nama: string; jumlah: number }[]>`
      SELECT l.nama_paket AS nama, COUNT(DISTINCT l.user_id)::int AS jumlah
        FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
       WHERE l.mulai <= ${kini} AND l.sampai > ${kini} GROUP BY 1 ORDER BY 2 DESC, 1`,
    sql<(Omit<KpiAdmin["akun"], "baruKini" | "baruLalu"> & { baru: number })[]>`
      SELECT COUNT(*)::int AS total,
             COUNT(*) FILTER (WHERE peran = 'user')::int AS pengguna,
             COUNT(*) FILTER (WHERE status = 'aktif')::int AS aktif,
             COUNT(*) FILTER (WHERE status = 'diblokir')::int AS diblokir,
             COUNT(*) FILTER (WHERE peran <> 'user')::int AS admin,
             COUNT(*) FILTER (WHERE created_at >= ${hariIni})::int AS baru
        FROM users`,
    sql<{ jumlah: number; nilai: string }[]>`
      SELECT COUNT(*)::int AS jumlah, COALESCE(SUM(jumlah), 0)::bigint AS nilai
        FROM transaksi WHERE status = 'menunggu' AND dibuat >= ${kini - 7 * HARI}`,
    // Langganan terakhir tiap akun; hanya yang berakhir dalam 7 hari.
    sql<KpiAdmin["berakhir"]>`
      SELECT * FROM (
        SELECT DISTINCT ON (l.user_id) l.user_id AS "userId", u.email, l.nama_paket AS paket, l.sampai
          FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
         WHERE l.sampai > ${kini}
         ORDER BY l.user_id, l.sampai DESC) x
       WHERE sampai <= ${kini + 7 * HARI} ORDER BY sampai LIMIT 6`,
    // Pemakaian dihitung sama dengan balasanTerpakai (langganan.ts): balasan AI semua nomor akun sejak langganan mulai.
    sql<KpiAdmin["kuotaMenipis"]>`
      SELECT l.user_id AS "userId", u.email, l.nama_paket AS paket, l.kuota_balasan AS kuota, p.terpakai
        FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
        CROSS JOIN LATERAL (
          SELECT COUNT(*)::int AS terpakai FROM numbers n JOIN ai_pakai a ON a.number_id = n.id AND a.waktu >= l.mulai AND NOT a.abaikan
           WHERE n.user_id = l.user_id) p
       WHERE l.mulai <= ${kini} AND l.sampai > ${kini} AND l.kuota_balasan > 0 AND p.terpakai >= l.kuota_balasan * 0.8
       ORDER BY p.terpakai::float8 / l.kuota_balasan DESC LIMIT 6`,
    sql<{ total: number; tertaut: KpiAdmin["nomor"]["tertaut"] | null }[]>`
      SELECT COUNT(*)::int AS total,
             json_agg(json_build_object('sesi', n.sesi, 'label', n.label, 'userId', n.user_id, 'email', u.email) ORDER BY n.id)
               FILTER (WHERE n.wa_id IS NOT NULL AND u.status = 'aktif') AS tertaut
        FROM numbers n JOIN users u ON u.id = n.user_id`,
  ]);

  return { pend, biaya, stat, bayar, perPaket, akun, tunggu, berakhir, menipis, nomor };
}

/**
 * KPI untuk beberapa periode sekaligus. Bagian bersama (sidik cache, akun pertama, rekap lampau, data hari ini &
 * keadaan sekarang) diambil SEKALI; tiap periode hanya penjumlahan rekap di memori. Dipakai Ringkasan untuk mengirim
 * keenam periode dalam satu tampilan, supaya pindah periode di browser instan tanpa permintaan ke server.
 */
export async function kpiAdminBanyak<P extends Periode>(daftar: readonly P[]): Promise<Record<P, KpiAdmin>> {
  const sql = await db();
  const kini = sekarang();
  const hariIni = awalHariWib(kini);
  const tglHariIni = tglWib(hariIni);
  const hariGrafik = tanggalTerakhir(kini, HARI_GRAFIK);
  // Deret harian (sparkline): dari awal periode; semua waktu = sejak akun pertama dibuat (MIN lewat users_created_at_idx).
  const [[mula], sidik, S] = await Promise.all([
    daftar.includes("semua" as P) ? sql<{ m: number | null }[]>`SELECT MIN(created_at) AS m FROM users` : Promise.resolve([{ m: null }]),
    sidikLampau(sql),
    ambilSekarang(sql, kini, hariIni),
  ]);
  const [B, R] = await Promise.all([
    sekali("janjiBerat", () => rekapBerat(sql, hariIni, sidik.berat, kini)),
    sekali("janjiRingan", () => rekapRingan(sql, hariIni, sidik.ringan, kini)),
  ]);

  const hasil = daftar.map((periode) => {
    const { awal, awalLalu, banding } = rentang(periode, hariIni);
    const m = periode === "semua" ? mula.m : awal;
    const nHari = Math.round((hariIni - awalHariWib(m ?? kini)) / HARI) + 1;
    const hari = tanggalTerakhir(kini, Math.min(MAKS_HARI_DERET, Math.max(1, nHari)));
    const langkah = Math.max(1, Math.ceil(hari.length / TITIK_SPARKLINE));
    const lampau = potong(B, R, { hariIni, awal, awalLalu, banding, hari });
    return [periode, gabung(periode, banding, lampau, S, { hari, hariGrafik, langkah, tglHariIni })] as const;
  });
  return Object.fromEntries(hasil) as Record<P, KpiAdmin>;
}

export async function kpiAdmin(periode: Periode = "semua"): Promise<KpiAdmin> {
  return (await kpiAdminBanyak([periode]))[periode];
}

/** Semua pilihan periode dalam satu panggilan (Ringkasan admin). */
export function kpiAdminSemuaPeriode(): Promise<Record<Periode, KpiAdmin>> {
  return kpiAdminBanyak(PILIHAN_PERIODE.map((p) => p.id));
}

/** Gabungkan data lampau (cache) satu periode dengan data hari ini menjadi angka KPI lengkap. */
function gabung(
  periode: Periode,
  banding: boolean,
  L: Lampau,
  S: Awaited<ReturnType<typeof ambilSekarang>>,
  o: { hari: string[]; hariGrafik: string[]; langkah: number; tglHariIni: string },
): KpiAdmin {
  const { pend, biaya, stat, bayar, perPaket, akun, tunggu, berakhir, menipis, nomor } = S;
  const { hari, hariGrafik, langkah, tglHariIni } = o;
  const pendHari = new Map<string, number>(L.pendHarian).set(tglHariIni, Number(pend[0].kini));
  const statHari = new Map<string, { masuk: number; dibalas: number }>(L.statHarian).set(tglHariIni, { masuk: stat[0].masuk, dibalas: stat[0].dibalas });
  const bayarHari = new Map<string, number>(L.bayarHarian).set(tglHariIni, bayar[0].kini);
  const { baru, ...akunKini } = akun[0];
  return {
    periode,
    banding,
    aktivitas: hariGrafik.map((t) => ({ tanggal: t, masuk: statHari.get(t)?.masuk ?? 0, dibalas: statHari.get(t)?.dibalas ?? 0 })),
    hari,
    pendapatan: {
      kini: L.pend.kini + Number(pend[0].kini),
      lalu: L.pend.lalu,
      transaksi: L.pend.n + pend[0].n,
      voucher: L.pend.voucher + Number(pend[0].voucher),
      transaksiVoucher: L.pend.nVoucher + pend[0].n_voucher,
      simbolis: L.pend.simbolis + pend[0].n_simbolis,
      harian: hari.map((t) => ({ tanggal: t, nilai: pendHari.get(t) ?? 0 })),
    },
    berbayar: {
      kini: bayar[0].kini,
      lalu: L.bayarLalu,
      gratis: bayar[0].aktif - bayar[0].kini,
      harian: isiCuplik(hari, [...bayarHari].map(([tanggal, nilai]) => ({ tanggal, nilai })), langkah),
      perPaket: [...perPaket],
    },
    balasan: {
      kini: L.stat.dibalas + stat[0].dibalas,
      lalu: L.stat.dibalasLalu,
      masuk: L.stat.masuk + stat[0].masuk,
      harian: hari.map((t) => ({ tanggal: t, masuk: statHari.get(t)?.masuk ?? 0, dibalas: statHari.get(t)?.dibalas ?? 0 })),
    },
    biayaAiUsd: { kini: L.biaya.kini + biaya[0].kini, lalu: L.biaya.lalu },
    akun: { ...akunKini, baruKini: L.akun.baruKini + baru, baruLalu: L.akun.baruLalu },
    menunggu: { jumlah: tunggu[0].jumlah, nilai: Number(tunggu[0].nilai) },
    berakhir: [...berakhir],
    kuotaMenipis: [...menipis],
    nomor: { total: nomor[0].total, tertaut: nomor[0].tertaut ?? [] },
  };
}

import "server-only";
import { db, sekarang } from "./db";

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

export const PILIHAN_PERIODE = [
  { id: "semua", label: "Semua waktu" },
  { id: "7", label: "7 hari" },
  { id: "30", label: "30 hari" },
  { id: "90", label: "90 hari" },
  { id: "bulan", label: "Bulan ini" },
  { id: "tahun", label: "Tahun ini" },
] as const;
export type Periode = (typeof PILIHAN_PERIODE)[number]["id"];

export function bacaPeriode(x: unknown): Periode {
  return PILIHAN_PERIODE.some((p) => p.id === x) ? (x as Periode) : "semua";
}

/** Teks periode untuk kalimat ("30 hari", "bulan ini", "semua waktu"). */
export function labelPeriode(p: Periode): string {
  return PILIHAN_PERIODE.find((x) => x.id === p)!.label.toLowerCase();
}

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
//   - LAMPAU  = semua yang terjadi sebelum 00.00 WIB hari ini (pendapatan, biaya AI, balasan, pendaftar, deret harian,
//               pembanding). Tidak berubah sepanjang hari -> dihitung sekali lalu disimpan di memori proses.
//   - HARI INI = data sejak 00.00 WIB + keadaan sekarang (pelanggan aktif, tagihan, nomor). Selalu diambil langsung,
//               query kecil lewat indeks, jadi data baru langsung terlihat tanpa menghitung ulang semuanya.
// Data lampau bisa berubah (refund, status transaksi, langganan diubah, akun/nomor dihapus): terdeteksi dari penghitung
// perubahan baris PostgreSQL (pg_stat_user_tables, < 1 ms) -> cache lampau dibuang dan dihitung ulang. Kolom yang
// berubah terus-menerus tanpa menyentuh masa lalu (balasan AI & stats hari ini, login terakhir) sengaja tidak ikut,
// supaya cache tidak terbuang tiap ada chat. Penjaga tambahan: umur cache maksimal CACHE_MAKS_DTK.
// ---------------------------------------------------------------------------------------------------------------------

const CACHE_MAKS_DTK = 15 * 60;

interface Lampau {
  sidik: string;
  dibuat: number;
  pend: { kini: number; lalu: number; n: number; voucher: number; nVoucher: number; simbolis: number };
  pendHarian: Map<string, number>;
  biaya: { kini: number; lalu: number };
  stat: { dibalas: number; dibalasLalu: number; masuk: number };
  statHarian: Map<string, { masuk: number; dibalas: number }>;
  akun: { baruKini: number; baruLalu: number };
  bayarLalu: number;
  bayarHarian: Map<string, number>;
}

const gc = globalThis as unknown as { __kpiLampau?: Map<string, Lampau>; __kpiStat?: { hit: number; miss: number } };
const cacheLampau: Map<string, Lampau> = (gc.__kpiLampau ??= new Map<string, Lampau>());
const statCache = (gc.__kpiStat ??= { hit: 0, miss: 0 });

/** Buang cache KPI (uji, atau setelah perubahan data lama yang perlu langsung terlihat). */
export function lupakanCacheKpi(): void {
  cacheLampau.clear();
}

/** Jumlah cache kena/meleset sejak proses mulai (untuk pengukuran). */
export function statistikCacheKpi(): { hit: number; miss: number } {
  return { ...statCache };
}

/**
 * Sidik perubahan data lampau: jumlah penghitung baris yang bisa mengubah angka sebelum hari ini. transaksi & langganan
 * = sisip/ubah/hapus (jarang: checkout, pembayaran, refund); users = sisip/hapus (bukan ubah: login terakhir sering
 * berubah); ai_pakai, stats, numbers = hapus saja (sisipan & upsert berjalan terus, tapi hanya menyentuh hari ini).
 */
async function sidikLampau(sql: Awaited<ReturnType<typeof db>>): Promise<string> {
  const [r] = await sql<{ s: string }[]>`
    SELECT COALESCE(SUM(CASE WHEN relname IN ('transaksi', 'langganan') THEN n_tup_ins + n_tup_upd + n_tup_del
                             WHEN relname = 'users' THEN n_tup_ins + n_tup_del
                             ELSE n_tup_del END), 0)::text AS s
      FROM pg_stat_user_tables
     WHERE schemaname = current_schema() AND relname IN ('transaksi', 'langganan', 'users', 'ai_pakai', 'stats', 'numbers')`;
  return r.s;
}

async function hitungLampau(
  sql: Awaited<ReturnType<typeof db>>,
  o: { hariIni: number; awal: number; awalLalu: number; banding: boolean; hari: string[]; tglDeret: string; langkah: number; sidik: string },
): Promise<Lampau> {
  const { hariIni, awal, awalLalu, banding, hari, tglDeret, langkah } = o;
  const tglHariIni = tglWib(hariIni);
  const tglAwal = tglWib(awal);
  const tglLalu = tglWib(awalLalu);
  const awalDeret = hariIni - (hari.length - 1) * HARI;
  const [pend, pendHarian, biaya, stat, statHarian, akun, bayarLalu, bayarHarian] = await Promise.all([
    sql<{ kini: string; lalu: string; n: number; voucher: string; n_voucher: number; n_simbolis: number }[]>`
      SELECT COALESCE(SUM(jumlah) FILTER (WHERE dibayar >= ${awal} AND jumlah >= ${MIN_TUNAI}), 0)::bigint AS kini,
             COALESCE(SUM(jumlah) FILTER (WHERE dibayar < ${awal} AND jumlah >= ${MIN_TUNAI}), 0)::bigint AS lalu,
             COUNT(*) FILTER (WHERE dibayar >= ${awal} AND jumlah >= ${MIN_TUNAI})::int AS n,
             COALESCE(SUM(jumlah) FILTER (WHERE dibayar >= ${awal} AND jumlah >= ${MIN_TUNAI} AND metode = 'voucher'), 0)::bigint AS voucher,
             COUNT(*) FILTER (WHERE dibayar >= ${awal} AND jumlah >= ${MIN_TUNAI} AND metode = 'voucher')::int AS n_voucher,
             COUNT(*) FILTER (WHERE dibayar >= ${awal} AND jumlah < ${MIN_TUNAI})::int AS n_simbolis
        FROM transaksi WHERE status = 'lunas' AND dibayar >= ${awalLalu} AND dibayar < ${hariIni}`,
    sql<{ tanggal: string; nilai: number }[]>`
      SELECT to_char(to_timestamp(dibayar) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tanggal, SUM(jumlah)::bigint AS nilai
        FROM transaksi WHERE status = 'lunas' AND dibayar >= ${Math.max(awal, awalDeret)} AND dibayar < ${hariIni} AND jumlah >= ${MIN_TUNAI} GROUP BY 1`,
    sql<{ kini: number; lalu: number }[]>`
      SELECT COALESCE(SUM(biaya_usd) FILTER (WHERE waktu >= ${awal}), 0)::float8 AS kini,
             COALESCE(SUM(biaya_usd) FILTER (WHERE waktu < ${awal}), 0)::float8 AS lalu
        FROM ai_pakai WHERE waktu >= ${awalLalu} AND waktu < ${hariIni}`,
    sql<{ dibalas: number; dibalas_lalu: number; masuk: number }[]>`
      SELECT COALESCE(SUM(dibalas) FILTER (WHERE tanggal >= ${tglAwal}::date), 0)::int AS dibalas,
             COALESCE(SUM(dibalas) FILTER (WHERE tanggal < ${tglAwal}::date), 0)::int AS dibalas_lalu,
             COALESCE(SUM(masuk) FILTER (WHERE tanggal >= ${tglAwal}::date), 0)::int AS masuk
        FROM stats WHERE tanggal >= ${tglLalu}::date AND tanggal < ${tglHariIni}::date`,
    sql<{ tanggal: string; masuk: number; dibalas: number }[]>`
      SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, SUM(masuk)::int AS masuk, SUM(dibalas)::int AS dibalas
        FROM stats WHERE tanggal >= ${tglDeret}::date AND tanggal < ${tglHariIni}::date GROUP BY 1`,
    sql<{ baru_kini: number; baru_lalu: number }[]>`
      SELECT COUNT(*) FILTER (WHERE created_at >= ${awal})::int AS baru_kini, COUNT(*) FILTER (WHERE created_at < ${awal})::int AS baru_lalu
        FROM users WHERE created_at >= ${awalLalu} AND created_at < ${hariIni}`,
    banding
      ? sql<{ n: number }[]>`
          SELECT COUNT(DISTINCT l.user_id)::int AS n FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
           WHERE l.mulai <= ${awal} AND l.sampai > ${awal}
             AND EXISTS (SELECT 1 FROM transaksi x WHERE x.langganan_id = l.id AND x.status = 'lunas' AND x.jumlah >= ${MIN_TUNAI})`
      : Promise.resolve([{ n: 0 }]),
    // Pelanggan berbayar di akhir hari-hari lampau yang dicuplik (tiap `langkah` hari mundur dari kemarin/hari ini),
    // paling banyak TITIK_SPARKLINE titik. Langganan berbayar disaring SEKALI (CTE, transaksi_lunas_langganan_idx) lalu
    // dicocokkan ke titik di memori: 730 hari x 60 ribu langganan dari ±3,9 dtk (nested loop per hari) ke puluhan ms.
    sql<{ tanggal: string; nilai: number }[]>`
      WITH lb AS MATERIALIZED (
        SELECT l.user_id, l.mulai, l.sampai FROM langganan l JOIN users u ON u.id = l.user_id AND u.peran = 'user'
         WHERE l.sampai > ${awalDeret}
           AND EXISTS (SELECT 1 FROM transaksi x WHERE x.langganan_id = l.id AND x.status = 'lunas' AND x.jumlah >= ${MIN_TUNAI}))
      SELECT to_char(to_timestamp(t) AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS tanggal, COUNT(DISTINCT lb.user_id)::int AS nilai
        FROM generate_series(${hariIni + HARI - 1 - langkah * HARI}::bigint, ${awalDeret}::bigint, ${-langkah * HARI}::bigint) AS t
        JOIN lb ON lb.mulai <= t AND lb.sampai > t
       GROUP BY 1`,
  ]);
  return {
    sidik: o.sidik,
    dibuat: sekarang(),
    pend: {
      kini: Number(pend[0].kini),
      lalu: Number(pend[0].lalu),
      n: pend[0].n,
      voucher: Number(pend[0].voucher),
      nVoucher: pend[0].n_voucher,
      simbolis: pend[0].n_simbolis,
    },
    pendHarian: new Map(pendHarian.map((b) => [b.tanggal, Number(b.nilai)])),
    biaya: { kini: biaya[0].kini, lalu: biaya[0].lalu },
    stat: { dibalas: stat[0].dibalas, dibalasLalu: stat[0].dibalas_lalu, masuk: stat[0].masuk },
    statHarian: new Map(statHarian.map((s) => [s.tanggal, { masuk: s.masuk, dibalas: s.dibalas }])),
    akun: { baruKini: akun[0].baru_kini, baruLalu: akun[0].baru_lalu },
    bayarLalu: bayarLalu[0].n,
    bayarHarian: new Map(bayarHarian.map((b) => [b.tanggal, b.nilai])),
  };
}

export async function kpiAdmin(periode: Periode = "semua"): Promise<KpiAdmin> {
  const sql = await db();
  const kini = sekarang();
  const hariIni = awalHariWib(kini);
  const { awal, awalLalu, banding } = rentang(periode, hariIni);
  // Deret harian (sparkline): dari awal periode; semua waktu = sejak akun pertama dibuat (MIN lewat users_created_at_idx).
  const [[mula], sidik] = await Promise.all([
    periode === "semua" ? sql<{ m: number | null }[]>`SELECT MIN(created_at) AS m FROM users` : Promise.resolve([{ m: awal }]),
    sidikLampau(sql),
  ]);
  const nHari = Math.round((hariIni - awalHariWib(mula.m ?? kini)) / HARI) + 1;
  const hari = tanggalTerakhir(kini, Math.min(MAKS_HARI_DERET, Math.max(1, nHari)));
  const hariGrafik = tanggalTerakhir(kini, HARI_GRAFIK);
  const tglDeret = hari[0] < hariGrafik[0] ? hari[0] : hariGrafik[0];
  const langkah = Math.max(1, Math.ceil(hari.length / TITIK_SPARKLINE));
  const tglHariIni = tglWib(hariIni);

  // Cache lampau: kunci = periode + hari ini + panjang deret; sah selama sidik sama dan umurnya < CACHE_MAKS_DTK.
  const kunci = `${periode}|${hariIni}|${hari.length}`;
  let lampau = cacheLampau.get(kunci);
  if (!lampau || lampau.sidik !== sidik || kini - lampau.dibuat > CACHE_MAKS_DTK) {
    statCache.miss++;
    lampau = await hitungLampau(sql, { hariIni, awal, awalLalu, banding, hari, tglDeret, langkah, sidik });
    for (const k of cacheLampau.keys()) if (!k.includes(`|${hariIni}|`)) cacheLampau.delete(k); // hari lain = basi
    cacheLampau.set(kunci, lampau);
  } else statCache.hit++;

  // Hari ini + keadaan sekarang: selalu langsung dari database.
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

  const L = lampau;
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

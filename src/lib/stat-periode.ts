import "server-only";
import { db } from "./db";
import {
  type AngkaPeriode,
  type PeriodeTetap,
  type Rentang,
  HARI_RIWAYAT_CHAT,
  PERIODE_TETAP,
  awalWib,
  daftarHari,
  geserHari,
  nomorHari,
  rentangLalu,
  rentangTetap,
} from "./periode-nomor";

/**
 * Statistik satu nomor per periode (halaman detail nomor). Hemat: semua periode tetap dihitung dari DUA query kecil
 * lalu dipilih di klien tanpa permintaan baru; rentang custom = dua query yang sama untuk rentang itu.
 *   - pesan masuk & dibalas AI: tabel stats (satu baris per nomor per tanggal WIB, PK (number_id, tanggal));
 *   - pelanggan chat: pasangan (percakapan, hari) dari pesan pelanggan, lewat percakapan_nomor_waktu_idx (hanya chat
 *     yang aktif sejak awal rentang) + pesan_chat_percakapan_idx; histori pesan hanya HARI_RIWAYAT_CHAT hari;
 *   - prospek hot/warm/cold: penilaian minat terakhir AI per chat (percakapan.minat, minat_pada), indeks yang sama.
 */

type Sql = Awaited<ReturnType<typeof db>>;

async function barisStat(sql: Sql, numberId: number, dari: string, sampai: string) {
  const baris = await sql<{ tanggal: string; masuk: number; dibalas: number }[]>`
    SELECT to_char(tanggal, 'YYYY-MM-DD') AS tanggal, masuk, dibalas
      FROM stats
     WHERE number_id = ${numberId} AND tanggal BETWEEN ${dari}::date AND ${sampai}::date`;
  return new Map(baris.map((b) => [b.tanggal, b]));
}

/** Pasangan (percakapan, nomor hari WIB) yang berisi pesan pelanggan dalam rentang. */
async function hariPelanggan(sql: Sql, numberId: number, dari: string, sampai: string): Promise<{ c: number; h: number }[]> {
  const a = awalWib(dari);
  const z = awalWib(geserHari(sampai, 1));
  return sql<{ c: number; h: number }[]>`
    SELECT m.percakapan_id AS c, ((m.waktu + 25200) / 86400)::int AS h
      FROM percakapan p
      JOIN pesan_chat m ON m.percakapan_id = p.id AND m.peran = 0 AND m.waktu >= ${a} AND m.waktu < ${z}
     WHERE p.number_id = ${numberId} AND p.terakhir_pada >= ${a}
     GROUP BY 1, 2`;
}

/**
 * Tingkat minat & hari penilaian terakhir tiap chat prospek (prospek = 1, bukan spam) yang dinilai dalam rentang.
 * Lewat percakapan_nomor_waktu_idx: chat yang dinilai sejak `dari` pasti aktif sejak `dari` (terakhir_pada >= minat_pada).
 */
async function minatProspek(sql: Sql, numberId: number, dari: string, sampai: string): Promise<{ m: number; h: number }[]> {
  const a = awalWib(dari);
  const z = awalWib(geserHari(sampai, 1));
  return sql<{ m: number; h: number }[]>`
    SELECT minat AS m, ((minat_pada + 25200) / 86400)::int AS h
      FROM percakapan
     WHERE number_id = ${numberId} AND terakhir_pada >= ${a}
       AND prospek = 1 AND spam <> 1 AND minat IS NOT NULL AND minat_pada >= ${a} AND minat_pada < ${z}`;
}

const hitungProspek = (baris: { m: number; h: number }[], r: Rentang): AngkaPeriode["prospek"] => {
  const a = nomorHari(r.dari);
  const z = nomorHari(r.sampai);
  const hasil = { hot: 0, warm: 0, cold: 0 };
  for (const b of baris) if (b.h >= a && b.h <= z) hasil[b.m >= 2 ? "hot" : b.m === 1 ? "warm" : "cold"] += 1;
  return hasil;
};

function rakit(r: Rentang, stat: Map<string, { masuk: number; dibalas: number }>, pelanggan: number | null, prospek: AngkaPeriode["prospek"]): AngkaPeriode {
  const jumlah = (x: Rentang) =>
    daftarHari(x.dari, x.sampai).reduce((s, t) => ({ masuk: s.masuk + (stat.get(t)?.masuk ?? 0), dibalas: s.dibalas + (stat.get(t)?.dibalas ?? 0) }), { masuk: 0, dibalas: 0 });
  const kini = jumlah(r);
  const lalu = jumlah(rentangLalu(r));
  const hariDeret = r.dari === r.sampai ? daftarHari(geserHari(r.sampai, -6), r.sampai) : daftarHari(r.dari, r.sampai);
  return {
    ...r,
    masuk: kini.masuk,
    dibalas: kini.dibalas,
    masukLalu: lalu.masuk,
    dibalasLalu: lalu.dibalas,
    pelanggan,
    prospek,
    deret: hariDeret.map((t) => ({ tanggal: t, masuk: stat.get(t)?.masuk ?? 0, dibalas: stat.get(t)?.dibalas ?? 0 })),
  };
}

const hitungPelanggan = (pasangan: { c: number; h: number }[], r: Rentang): number => {
  const a = nomorHari(r.dari);
  const z = nomorHari(r.sampai);
  const set = new Set<number>();
  for (const p of pasangan) if (p.h >= a && p.h <= z) set.add(p.c);
  return set.size;
};

/** Pelanggan chat bisa dihitung bila awal rentang masih di dalam histori pesan. */
const dalamRiwayat = (r: Rentang, hariIni: string): boolean => r.dari >= geserHari(hariIni, -(HARI_RIWAYAT_CHAT - 1));

/** Angka kelima periode tetap sekaligus (dua query). */
export async function angkaPeriodeTetap(numberId: number, hariIni: string): Promise<Record<PeriodeTetap, AngkaPeriode>> {
  const sql = await db();
  const rentang = Object.fromEntries(PERIODE_TETAP.map((p) => [p, rentangTetap(p, hariIni)])) as Record<PeriodeTetap, Rentang>;
  // Paling awal yang dibutuhkan: pembanding 30 hari / bulan ini, dan deret 7 hari untuk "kemarin".
  const awal = [...Object.values(rentang).map((r) => rentangLalu(r).dari), geserHari(hariIni, -7)].sort()[0];
  // Histori chat: 30 hari terakhir sudah mencakup semua periode tetap yang masih di dalam histori.
  const awalMinat = [rentang["30"].dari, rentang.bulan.dari].sort()[0];
  const [stat, pasangan, minat] = await Promise.all([
    barisStat(sql, numberId, awal, hariIni),
    hariPelanggan(sql, numberId, rentang["30"].dari, hariIni),
    minatProspek(sql, numberId, awalMinat, hariIni),
  ]);
  return Object.fromEntries(
    PERIODE_TETAP.map((p) => [
      p,
      rakit(rentang[p], stat, dalamRiwayat(rentang[p], hariIni) ? hitungPelanggan(pasangan, rentang[p]) : null, hitungProspek(minat, rentang[p])),
    ]),
  ) as Record<PeriodeTetap, AngkaPeriode>;
}

/** Angka rentang custom (sudah diperiksa periksaCustom). */
export async function angkaRentang(numberId: number, r: Rentang, hariIni: string): Promise<AngkaPeriode> {
  const sql = await db();
  const pakaiChat = dalamRiwayat(r, hariIni);
  const [stat, pasangan, minat] = await Promise.all([
    // Pembanding + deret 7 hari bila rentangnya satu hari.
    barisStat(sql, numberId, [rentangLalu(r).dari, geserHari(r.sampai, -6)].sort()[0], r.sampai),
    pakaiChat ? hariPelanggan(sql, numberId, r.dari, r.sampai) : Promise.resolve([]),
    minatProspek(sql, numberId, r.dari, r.sampai),
  ]);
  return rakit(r, stat, pakaiChat ? hitungPelanggan(pasangan, r) : null, hitungProspek(minat, r));
}

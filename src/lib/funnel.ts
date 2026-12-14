import "server-only";
import { db, sekarang } from "./db";
import { statusAkunFitur } from "./katalog-pintar";
import { modeMesin } from "./mode";
import { type Nomor, nomorById, setFunnelNomor, setNamaTahap } from "./numbers";
import { JUMLAH_TAHAP, type RekapFunnel, namaTahap, rapikanNamaTahap } from "./funnel-def";
import { MINAT, buangTandaSistem, minatEfektif } from "./prospek-def";

/**
 * Funnel Lead (fitur custom per nomor, izin dari staf): tiap kontak punya tahap Inquiry -> Consultation -> Trial -> Paid
 * (namanya bisa diganti per nomor), terpisah dari tingkat minat dingin/hangat/panas.
 *
 *   - Tahap dinilai AI utama lewat tag <tahap> di jawaban yang sama (funnel-def.ts aturanFunnel), jadi tanpa panggilan AI
 *     tambahan. Kontak masuk funnel (tahap 1) begitu AI menilainya prospek. "Sudah beli" (<minat>beli</minat>) = tahap 4.
 *   - Otomatis hanya NAIK (UPSERT dengan WHERE tahap < baru: tanpa tulis bila tidak naik). Pemilik bisa mengoreksi ke
 *     tahap mana pun (otomatis = false).
 *   - Disimpan di tabel `funnel` (bukan percakapan) supaya jejaknya tetap ada setelah histori chat terhapus.
 */

/** Izin staf di nomor ini masih berlaku (masa berlakunya belum lewat). */
export const izinFunnelBerlaku = (n: Pick<Nomor, "funnel" | "funnel_sampai">, kini = sekarang()): boolean =>
  n.funnel && (n.funnel_sampai === null || n.funnel_sampai > kini);

/**
 * Nama tahap bila Funnel Lead berjalan di nomor ini, null bila tidak. Berjalan = diizinkan staf (masih berlaku) DAN paket
 * akun aktif (atau pemiliknya staf). Dibaca tiap balasan AI: izin dari cache nomor, status akun dipegang 60 dtk.
 */
export async function funnelNomor(numberId: number): Promise<string[] | null> {
  if (modeMesin()) return null;
  const n = await nomorById(numberId);
  if (!n || n.user_id === null || !izinFunnelBerlaku(n)) return null;
  return (await statusAkunFitur(n.user_id)).layak ? namaTahap(n.funnel_nama) : null;
}

/** Status izin satu nomor untuk tampilan: diizinkan staf, dan apakah sekarang benar-benar berjalan (paket aktif). */
export async function statusFunnel(n: Nomor | undefined): Promise<{ diizinkan: boolean; aktif: boolean }> {
  if (modeMesin() || !n || n.user_id === null || !izinFunnelBerlaku(n)) return { diizinkan: false, aktif: false };
  return { diizinkan: true, aktif: (await statusAkunFitur(n.user_id)).layak };
}

/** Staf menyalakan/mematikan izin Funnel Lead satu nomor; `hari` = masa berlaku (null = tanpa batas). */
export async function aturIzinFunnel(numberId: number, nyala: boolean, hari: number | null = null): Promise<void> {
  await setFunnelNomor(numberId, nyala, nyala && hari ? sekarang() + hari * 86400 : null);
}

/** Simpan nama 4 tahap (isian form apa adanya, dirapikan di sini). Mengembalikan nama yang dipakai. */
export async function simpanNamaTahap(numberId: number, isian: unknown): Promise<string[]> {
  const nama = rapikanNamaTahap(isian);
  await setNamaTahap(numberId, nama);
  return namaTahap(nama);
}

/** `CASE WHEN tahap >= i THEN t END` untuk kolom tahap2..4_pada saat baris baru dibuat. */
const padaAwal = (tahap: number, i: number, t: number): number | null => (tahap >= i ? t : null);

/**
 * Catat tahap hasil penilaian AI untuk satu chat: baris baru (tahap >= 1) atau naik dari tahap tersimpan. Tahap di
 * bawahnya yang belum tercatat ikut diisi waktu yang sama (lompat 1 -> 3 = sudah melewati 2). Tidak naik = tanpa tulis.
 * Telepon & nama disalin dari percakapan supaya tetap ada walau histori chat-nya kelak terhapus.
 */
export async function catatTahap(kunci: string, numberId: number, tahap: number): Promise<void> {
  if (!Number.isInteger(tahap) || tahap < 1 || tahap > JUMLAH_TAHAP) return;
  const t = sekarang();
  const sql = await db();
  await sql`
    INSERT INTO funnel (kunci, number_id, telepon, nama, tahap, otomatis, tahap1_pada, tahap2_pada, tahap3_pada, tahap4_pada, diubah)
    SELECT ${kunci}::text, ${numberId}::int, p.telepon, p.nama, ${tahap}::smallint, true, ${t}::bigint,
           ${padaAwal(tahap, 2, t)}::bigint, ${padaAwal(tahap, 3, t)}::bigint, ${padaAwal(tahap, 4, t)}::bigint, ${t}::bigint
      FROM (SELECT 1) x LEFT JOIN percakapan p ON p.kunci = ${kunci}
    ON CONFLICT (kunci) DO UPDATE SET
      tahap       = EXCLUDED.tahap,
      otomatis    = true,
      telepon     = COALESCE(EXCLUDED.telepon, funnel.telepon),
      nama        = COALESCE(EXCLUDED.nama, funnel.nama),
      tahap2_pada = COALESCE(funnel.tahap2_pada, EXCLUDED.tahap2_pada),
      tahap3_pada = COALESCE(funnel.tahap3_pada, EXCLUDED.tahap3_pada),
      tahap4_pada = COALESCE(funnel.tahap4_pada, EXCLUDED.tahap4_pada),
      diubah      = EXCLUDED.diubah
    WHERE funnel.tahap < EXCLUDED.tahap`;
}

/**
 * Pemilik mengoreksi tahap satu kontak (boleh turun). Waktu tahap yang belum tercatat diisi sekarang; waktu tahap di
 * atasnya dihapus. Mengembalikan false bila kontak itu bukan milik nomor ini.
 */
export async function ubahTahap(numberId: number, kunci: string, tahap: number): Promise<boolean> {
  if (!Number.isInteger(tahap) || tahap < 1 || tahap > JUMLAH_TAHAP) return false;
  const t = sekarang();
  const sql = await db();
  const r = await sql`
    UPDATE funnel SET
      tahap = ${tahap}, otomatis = false, diubah = ${t},
      tahap2_pada = CASE WHEN ${tahap} >= 2 THEN COALESCE(tahap2_pada, ${t}) END,
      tahap3_pada = CASE WHEN ${tahap} >= 3 THEN COALESCE(tahap3_pada, ${t}) END,
      tahap4_pada = CASE WHEN ${tahap} >= 4 THEN COALESCE(tahap4_pada, ${t}) END
    WHERE kunci = ${kunci} AND number_id = ${numberId}`;
  return r.count > 0;
}

/** Awal periode rekap (detik epoch) dari jumlah hari; 0 = semua. */
export const awalPeriode = (hari: number, kini = sekarang()): number => (hari > 0 ? kini - hari * 86400 : 0);

/** Jumlah kontak per tahap untuk lead yang MASUK sejak `sejak` (index-only scan funnel_nomor_idx, satu GROUP BY). */
export async function rekapFunnel(numberId: number, sejak = 0): Promise<RekapFunnel> {
  const sql = await db();
  const baris = await sql<{ tahap: number; n: number }[]>`
    SELECT tahap, count(*)::int AS n FROM funnel WHERE number_id = ${numberId} AND tahap1_pada >= ${sejak} GROUP BY tahap`;
  const per = Array.from({ length: JUMLAH_TAHAP }, (_, i) => baris.find((b) => b.tahap === i + 1)?.n ?? 0);
  return { per, total: per.reduce((a, b) => a + b, 0) };
}

export interface KontakFunnel {
  kunci: string;
  telepon: string | null;
  nama: string | null;
  tahap: number;
  otomatis: boolean;
  /** Waktu tiap tahap tercapai (indeks 0 = tahap 1); null = belum. */
  pada: (number | null)[];
  /** Tingkat minat saat ini (0 dingin, 1 hangat, 2 panas; null = belum dinilai / histori chat sudah terhapus). */
  minat: number | null;
}

export const BATAS_DAFTAR_FUNNEL = 25;

/**
 * Kontak funnel satu nomor, masuk terbaru dulu, opsional satu tahap saja. Paginasi kursor (tahap1_pada, kunci) tanpa
 * OFFSET, di atas funnel_nomor_idx; minat diambil lewat indeks unik percakapan.kunci.
 */
export async function daftarFunnel(
  numberId: number,
  o: { tahap?: number; sejak?: number; kursor?: { t: number; k: string } | null; batas?: number; maksBatas?: number } = {},
): Promise<{ daftar: KontakFunnel[]; adaLagi: boolean }> {
  const batas = Math.min(Math.max(1, o.batas ?? BATAS_DAFTAR_FUNNEL), o.maksBatas ?? 50);
  const tahap = Number.isInteger(o.tahap) && o.tahap! >= 1 && o.tahap! <= JUMLAH_TAHAP ? o.tahap! : 0;
  const k = o.kursor ?? null;
  const sql = await db();
  const baris = await sql<
    { kunci: string; telepon: string | null; nama: string | null; tahap: number; otomatis: boolean; t1: number; t2: number | null; t3: number | null; t4: number | null; prospek: number | null; minat: number | null; minat_pada: number | null }[]
  >`
    SELECT f.kunci, COALESCE(f.telepon, p.telepon) AS telepon, COALESCE(p.nama, f.nama) AS nama, f.tahap, f.otomatis,
           f.tahap1_pada AS t1, f.tahap2_pada AS t2, f.tahap3_pada AS t3, f.tahap4_pada AS t4, p.prospek, p.minat, p.minat_pada
      FROM funnel f LEFT JOIN percakapan p ON p.kunci = f.kunci
     WHERE f.number_id = ${numberId} AND f.tahap1_pada >= ${o.sejak ?? 0}
       AND (${tahap} = 0 OR f.tahap = ${tahap})
       AND (${k === null} OR (f.tahap1_pada, f.kunci) < (${k?.t ?? 0}, ${k?.k ?? ""}))
     ORDER BY f.tahap1_pada DESC, f.kunci DESC
     LIMIT ${batas + 1}`;
  const kini = sekarang();
  const daftar = baris.slice(0, batas).map((b) => ({
    kunci: b.kunci,
    telepon: b.telepon,
    nama: b.nama,
    tahap: b.tahap,
    otomatis: b.otomatis,
    pada: [b.t1, b.t2, b.t3, b.t4],
    minat: b.prospek === 1 ? minatEfektif(b.minat, b.minat_pada, kini) : null,
  }));
  return { daftar, adaLagi: baris.length > batas };
}

// ---------- Ekspor CSV (dialirkan per 500 baris lewat kursor; memori tetap kecil walau puluhan ribu pesan) ----------

/** Satu sel CSV (RFC 4180). Sel diawali = + - @ diberi kutip tunggal supaya tidak dijalankan sebagai rumus di Excel/Sheets. */
export function selCsv(v: string | number | boolean | null | undefined): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Detik epoch -> "YYYY-MM-DD HH:MM:SS" WIB (kosong bila null). */
export const waktuWibCsv = (d: number | null | undefined): string => (d ? new Date((d + 7 * 3600) * 1000).toISOString().replace("T", " ").slice(0, 19) : "");

const STATUS_PROSPEK = ["baru", "prospek", "dibisukan", "bot"];
const PENGIRIM = ["pelanggan", "ai", "manusia"];

export const KEPALA_KONTAK = [
  "id_kontak", "telepon", "nama", "tahap_ke", "tahap", "tahap_sumber", "tahap1_wib", "tahap2_wib", "tahap3_wib", "tahap4_wib",
  "minat", "status_prospek", "pesan_masuk", "balasan_ai", "balasan_manusia", "chat_terakhir_wib",
];

/** Satu kontak untuk ekspor (CSV, Excel, PDF): chat yang masih tersimpan dan/atau baris funnel-nya. */
export interface BarisKontak {
  kunci: string;
  telepon: string | null;
  nama: string | null;
  /** Tahap funnel 1-4; null = chat ini belum masuk funnel. */
  tahap: number | null;
  otomatis: boolean | null;
  /** Waktu tiap tahap tercapai (indeks 0 = tahap 1). */
  pada: (number | null)[];
  /** Tingkat minat saat ini (0 dingin, 1 hangat, 2 panas) atau null. */
  minat: number | null;
  /** Status penyaring prospek (null = histori chat sudah terhapus). */
  prospek: number | null;
  masuk_n: number | null;
  bot_n: number | null;
  manusia_n: number | null;
  terakhir_pada: number | null;
}

/**
 * Semua kontak nomor ini beserta labelnya: tiap chat yang masih tersimpan (+ tahap funnel bila ada) dan kontak funnel
 * yang histori chat-nya sudah terhapus. Dialirkan per 500 baris lewat kursor.
 */
export async function* barisKontak(numberId: number): AsyncGenerator<BarisKontak[]> {
  const sql = await db();
  const kini = sekarang();
  const kueri = sql<
    { kunci: string; telepon: string | null; nama: string | null; tahap: number | null; otomatis: boolean | null; t1: number | null; t2: number | null; t3: number | null; t4: number | null; prospek: number | null; minat: number | null; minat_pada: number | null; masuk_n: number | null; bot_n: number | null; manusia_n: number | null; terakhir_pada: number | null }[]
  >`
    SELECT p.kunci, COALESCE(p.telepon, f.telepon) AS telepon, COALESCE(p.nama, f.nama) AS nama, f.tahap, f.otomatis,
           f.tahap1_pada AS t1, f.tahap2_pada AS t2, f.tahap3_pada AS t3, f.tahap4_pada AS t4,
           p.prospek, p.minat, p.minat_pada, p.masuk_n, p.bot_n, p.manusia_n, p.terakhir_pada
      FROM percakapan p LEFT JOIN funnel f ON f.kunci = p.kunci
     WHERE p.number_id = ${numberId}
    UNION ALL
    SELECT f.kunci, f.telepon, f.nama, f.tahap, f.otomatis, f.tahap1_pada, f.tahap2_pada, f.tahap3_pada, f.tahap4_pada,
           NULL, NULL, NULL, NULL, NULL, NULL, NULL
      FROM funnel f
     WHERE f.number_id = ${numberId} AND NOT EXISTS (SELECT 1 FROM percakapan p WHERE p.kunci = f.kunci)`;
  for await (const kelompok of kueri.cursor(500)) {
    yield kelompok.map((b) => ({
      kunci: b.kunci,
      telepon: b.telepon,
      nama: b.nama,
      tahap: b.tahap,
      otomatis: b.otomatis,
      pada: [b.t1, b.t2, b.t3, b.t4],
      minat: b.prospek === 1 ? minatEfektif(b.minat, b.minat_pada, kini) : null,
      prospek: b.prospek,
      masuk_n: b.masuk_n,
      bot_n: b.bot_n,
      manusia_n: b.manusia_n,
      terakhir_pada: b.terakhir_pada,
    }));
  }
}

/** Kontak & label dalam CSV (baris tanpa baris baru), per kelompok. Format kolomnya tetap untuk impor database. */
export async function* eksporKontak(numberId: number, nama: readonly string[]): AsyncGenerator<string[]> {
  for await (const kelompok of barisKontak(numberId)) {
    yield kelompok.map((b) =>
      [
        b.kunci, b.telepon, b.nama, b.tahap, b.tahap ? nama[b.tahap - 1] : "", b.tahap ? (b.otomatis ? "otomatis" : "manual") : "",
        ...b.pada.map(waktuWibCsv),
        b.minat === null ? "" : MINAT[b.minat], b.prospek === null ? "" : (STATUS_PROSPEK[b.prospek] ?? ""), b.masuk_n, b.bot_n, b.manusia_n, waktuWibCsv(b.terakhir_pada),
      ]
        .map(selCsv)
        .join(","),
    );
  }
}

export const KEPALA_PESAN = ["id_kontak", "telepon", "nama", "waktu_wib", "pengirim", "isi"];

/** Satu pesan untuk ekspor; teks balasan AI sudah bersih dari tanda sistem. peran: 0 pelanggan, 1 AI, 2 manusia. */
export interface BarisPesan {
  kunci: string;
  telepon: string | null;
  nama: string | null;
  waktu: number;
  peran: number;
  teks: string;
}

/** Semua pesan yang masih tersimpan di nomor ini, per chat lalu urut waktu; dialirkan per 500 baris. */
export async function* barisPesan(numberId: number): AsyncGenerator<BarisPesan[]> {
  const sql = await db();
  const kueri = sql<BarisPesan[]>`
    SELECT p.kunci, p.telepon, p.nama, m.waktu, m.peran, m.teks
      FROM percakapan p JOIN pesan_chat m ON m.percakapan_id = p.id
     WHERE p.number_id = ${numberId}
     ORDER BY p.id, m.id`;
  for await (const kelompok of kueri.cursor(500)) yield kelompok.map((b) => (b.peran === 1 ? { ...b, teks: buangTandaSistem(b.teks) } : b));
}

/** Riwayat chat dalam CSV, per kelompok. */
export async function* eksporPesan(numberId: number): AsyncGenerator<string[]> {
  for await (const kelompok of barisPesan(numberId))
    yield kelompok.map((b) => [b.kunci, b.telepon, b.nama, waktuWibCsv(b.waktu), PENGIRIM[b.peran] ?? "", b.teks].map(selCsv).join(","));
}

/**
 * Bahan laporan PDF: kontak funnel yang MASUK sejak `sejak` (opsional satu tahap), terbaru dulu, paling banyak
 * `maksKontak`; tiap kontak membawa paling banyak `maksPesan` pesan terakhirnya (urut waktu), total `maksTotal` pesan.
 * Dua query: kontak lewat funnel_nomor_idx, pesan lewat LATERAL per chat di indeks (percakapan_id, id DESC).
 */
export async function bahanLaporan(
  numberId: number,
  o: { sejak?: number; tahap?: number; maksKontak?: number; maksPesan?: number; maksTotal?: number } = {},
): Promise<{ kontak: (KontakFunnel & { pesan: BarisPesan[] })[]; kontakTerpotong: boolean; pesanTerpotong: boolean }> {
  const maksKontak = o.maksKontak ?? 200;
  const maksPesan = o.maksPesan ?? 40;
  const maksTotal = o.maksTotal ?? 2500;
  const tahap = Number.isInteger(o.tahap) && o.tahap! >= 1 && o.tahap! <= JUMLAH_TAHAP ? o.tahap! : 0;
  const { daftar, adaLagi } = await daftarFunnel(numberId, { sejak: o.sejak ?? 0, tahap, batas: maksKontak, maksBatas: maksKontak });
  const kunci = daftar.map((k) => k.kunci);
  const sql = await db();
  const pesan = kunci.length
    ? await sql<(BarisPesan & { urut: number })[]>`
        SELECT k.kunci, p.telepon, p.nama, m.waktu, m.peran, m.teks, k.urut::int AS urut
          FROM unnest(${kunci}::text[]) WITH ORDINALITY AS k(kunci, urut)
          JOIN percakapan p ON p.kunci = k.kunci AND p.number_id = ${numberId}
          CROSS JOIN LATERAL (SELECT id, waktu, peran, teks FROM pesan_chat WHERE percakapan_id = p.id ORDER BY id DESC LIMIT ${maksPesan + 1}) m
         ORDER BY k.urut, m.id
         LIMIT ${maksTotal + 1}`
    : [];
  const per = new Map<string, BarisPesan[]>();
  let pesanTerpotong = pesan.length > maksTotal;
  for (const b of pesan.slice(0, maksTotal)) {
    const x = per.get(b.kunci) ?? [];
    x.push({ kunci: b.kunci, telepon: b.telepon, nama: b.nama, waktu: b.waktu, peran: b.peran, teks: b.peran === 1 ? buangTandaSistem(b.teks) : b.teks });
    per.set(b.kunci, x);
  }
  for (const [k, x] of per)
    if (x.length > maksPesan) {
      per.set(k, x.slice(-maksPesan));
      pesanTerpotong = true;
    }
  return { kontak: daftar.map((k) => ({ ...k, pesan: per.get(k.kunci) ?? [] })), kontakTerpotong: adaLagi, pesanTerpotong };
}

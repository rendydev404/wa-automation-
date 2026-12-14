import "server-only";
import { db, sekarang } from "./db";
import { akunBerbayar } from "./langganan";
import { staf } from "./peran";
import { modeMesin } from "./mode";
import { type Nomor, nomorById, nomorMilik, setKatalogPintarNomor } from "./numbers";
import {
  BATAS_MATERI,
  type JenisMateri,
  MAKS_TEKS_SAPAAN,
  type Materi,
  SAPAAN_KOSONG,
  type SapaanIklan,
  batasByteMateri,
} from "./katalog-def";

/**
 * Katalog Pintar (docs/plans/2026-12-05-katalog-pintar-lead-iklan.md): materi jawaban per item katalog (brosur, video,
 * PDF + teks), sapaan pertama untuk lead iklan, dan notifikasi prospek ke Telegram (telegram.ts). Izin PER NOMOR dari
 * staf (numbers.katalog_pintar), berlaku selama paket akun aktif; nomor milik staf selalu boleh.
 */

export class MateriError extends Error {
  en?: string;
  constructor(message: string, en?: string) {
    super(message);
    this.en = en;
  }
}

const g = globalThis as unknown as { __waPintarAkun?: Map<number, { at: number; staf: boolean; layak: boolean }>; __waSapaan?: Map<number, { at: number; s: SapaanIklan }> };
const cacheAkun = (g.__waPintarAkun ??= new Map());
const cacheSapaan = (g.__waSapaan ??= new Map());

/** Pemilik nomor: staf? layak = staf atau paketnya aktif. Dipegang 60 dtk (dibaca tiap pesan masuk). */
async function akun(userId: number): Promise<{ staf: boolean; layak: boolean }> {
  const c = cacheAkun.get(userId);
  if (c && Date.now() - c.at < 60_000) return c;
  const sql = await db();
  const [u] = await sql<{ peran: string }[]>`SELECT peran FROM users WHERE id = ${userId}`;
  const s = !!u && staf(u.peran);
  const r = { at: Date.now(), staf: s, layak: !!u && (s || (await akunBerbayar(userId))) };
  cacheAkun.set(userId, r);
  return r;
}

/** Status akun yang sama (cache 60 dtk), dipakai fitur izin per nomor lain (funnel.ts). */
export const statusAkunFitur = akun;

/** Izin staf di nomor ini masih berlaku (masa berlakunya belum lewat). Lewat = mati sendiri, tanpa penjadwal. */
export const izinPintarBerlaku = (n: Pick<Nomor, "katalog_pintar" | "katalog_pintar_sampai">, kini = sekarang()): boolean =>
  n.katalog_pintar && (n.katalog_pintar_sampai === null || n.katalog_pintar_sampai > kini);

/**
 * Nomor ini boleh memakai Katalog Pintar: pemiliknya staf, atau staf mengizinkan nomor ini (numbers.katalog_pintar)
 * DAN paket akunnya aktif. Izin dibaca dari cache nomor (tanpa query); status akun dipegang 60 dtk.
 */
export async function katalogPintarNomor(numberId: number): Promise<boolean> {
  if (modeMesin()) return false;
  const n = await nomorById(numberId);
  if (!n || n.user_id === null) return false;
  const a = await akun(n.user_id);
  return a.layak && (a.staf || izinPintarBerlaku(n));
}

/** Akun ini punya setidaknya satu nomor Katalog Pintar yang aktif (atau staf): untuk Telegram & pengumuman fitur. */
export async function katalogPintarBoleh(userId: number | null): Promise<boolean> {
  if (userId === null || modeMesin()) return false;
  const a = await akun(userId);
  return a.layak && (a.staf || (await nomorMilik(userId)).some((n) => izinPintarBerlaku(n)));
}

/** Status izin satu nomor untuk tampilan: diizinkan staf, dan apakah sekarang benar-benar aktif (paket berjalan). */
export async function statusPintar(numberId: number): Promise<{ diizinkan: boolean; aktif: boolean }> {
  const n = modeMesin() ? undefined : await nomorById(numberId);
  if (!n || n.user_id === null) return { diizinkan: false, aktif: false };
  const a = await akun(n.user_id);
  const diizinkan = a.staf || izinPintarBerlaku(n);
  return { diizinkan, aktif: diizinkan && a.layak };
}

/**
 * Staf menyalakan/mematikan izin Katalog Pintar satu nomor; `hari` = masa berlaku (null = tanpa batas). Mengembalikan
 * pemiliknya (null = nomor tidak ada).
 */
export async function aturIzinPintar(numberId: number, nyala: boolean, hari: number | null = null): Promise<number | null> {
  const r = await setKatalogPintarNomor(numberId, nyala, nyala && hari ? sekarang() + hari * 86400 : null);
  if (r?.user_id != null) cacheAkun.delete(r.user_id);
  return r ? r.user_id : null;
}

/** Jenis berkas dari isinya (magic bytes), bukan dari nama/tipe kiriman browser. */
export function jenisBerkasMateri(d: Uint8Array): { jenis: JenisMateri; mime: string } | null {
  if (d[0] === 0xff && d[1] === 0xd8 && d[2] === 0xff) return { jenis: "gambar", mime: "image/jpeg" };
  if (d[0] === 0x89 && d[1] === 0x50 && d[2] === 0x4e && d[3] === 0x47) return { jenis: "gambar", mime: "image/png" };
  if (d.length > 12 && String.fromCharCode(...d.slice(0, 4)) === "RIFF" && String.fromCharCode(...d.slice(8, 12)) === "WEBP") return { jenis: "gambar", mime: "image/webp" };
  if (d.length > 5 && String.fromCharCode(...d.slice(0, 5)) === "%PDF-") return { jenis: "dokumen", mime: "application/pdf" };
  // MP4 / MOV (ISO base media): kotak "ftyp" di byte 4. WhatsApp memutar H.264/AAC; dikirim sebagai video/mp4.
  if (d.length > 12 && String.fromCharCode(...d.slice(4, 8)) === "ftyp") return { jenis: "video", mime: "video/mp4" };
  return null;
}

const KOLOM_MATERI = `id, produk_id AS "produkId", topik, teks, jenis, mime, nama_berkas AS "namaBerkas", ukuran, urutan, dikirim_n AS "dikirimN", diubah`;

/** Materi semua item satu nomor (tanpa isi berkas), dikelompokkan per item. */
export async function daftarMateri(numberId: number): Promise<Map<number, Materi[]>> {
  const sql = await db();
  const baris = await sql<Materi[]>`SELECT ${sql.unsafe(KOLOM_MATERI)} FROM produk_materi WHERE number_id = ${numberId} ORDER BY produk_id, urutan, id`;
  const per = new Map<number, Materi[]>();
  for (const m of baris) {
    const x = per.get(m.produkId);
    if (x) x.push(m);
    else per.set(m.produkId, [m]);
  }
  return per;
}

export interface IsianMateri {
  id?: number;
  produkId: number;
  topik: string;
  teks: string;
  /** undefined = berkas tidak diubah; null = berkas dihapus. */
  berkas?: Uint8Array | null;
  namaAsli?: string | null;
}

export function periksaIsianMateri(m: IsianMateri): { jenis: JenisMateri; mime: string } | null {
  if (m.topik.trim().length < 2) throw new MateriError("Topik wajib diisi (mis. Brosur, Lokasi, Skema cicilan).", "Topic is required (e.g. Brochure, Location, Installments).");
  if (m.topik.length > BATAS_MATERI.topik) throw new MateriError(`Topik maksimal ${BATAS_MATERI.topik} karakter.`, `Topic can be at most ${BATAS_MATERI.topik} characters.`);
  if (m.teks.length > BATAS_MATERI.teks) throw new MateriError(`Teks jawaban maksimal ${BATAS_MATERI.teks} karakter.`, `Answer text can be at most ${BATAS_MATERI.teks} characters.`);
  if (!m.berkas) {
    if (m.berkas === null && !m.teks.trim()) throw new MateriError("Isi teks jawaban atau unggah berkas.", "Fill in the answer text or upload a file.");
    return null;
  }
  const j = jenisBerkasMateri(m.berkas);
  if (!j) throw new MateriError("Berkas harus gambar (JPG/PNG/WebP), video MP4, atau PDF.", "File must be an image (JPG/PNG/WebP), an MP4 video, or a PDF.");
  const maks = batasByteMateri(j.jenis);
  if (m.berkas.length > maks) {
    const mb = Math.round(maks / 1_000_000);
    throw new MateriError(`Berkas ${j.jenis === "dokumen" ? "PDF" : j.jenis} maksimal ${mb} MB.`, `${j.jenis === "dokumen" ? "PDF" : j.jenis === "video" ? "Video" : "Image"} files can be at most ${mb} MB.`);
  }
  return j;
}

/** Tambah (tanpa id) atau ubah materi milik item di nomor ini; mengembalikan id. */
export async function simpanMateri(numberId: number, m: IsianMateri): Promise<number> {
  const j = periksaIsianMateri(m);
  const sql = await db();
  const t = sekarang();
  const topik = m.topik.trim();
  const teks = m.teks.trim();
  const berkas = m.berkas ? Buffer.from(m.berkas) : null;
  const namaAsli = (m.namaAsli ?? "").replace(/[\\/:*?"<>|\n\r]+/g, " ").trim().slice(0, 120) || null;
  return sql.begin(async (tx) => {
    const [p] = await tx<{ id: number }[]>`SELECT id FROM produk WHERE id = ${m.produkId} AND number_id = ${numberId} FOR UPDATE`;
    if (!p) throw new MateriError("Item katalog tidak ditemukan.", "Catalog item not found.");
    if (berkas) {
      const [{ total }] = await tx<{ total: number }[]>`
        SELECT COALESCE(SUM(ukuran), 0)::bigint AS total FROM produk_materi WHERE number_id = ${numberId} AND id <> ${m.id ?? 0}`;
      if (total + berkas.length > BATAS_MATERI.totalByte)
        throw new MateriError(`Ruang berkas nomor ini penuh (maksimal ${BATAS_MATERI.totalByte / 1_000_000} MB). Hapus materi lama dulu.`, `This number's file space is full (max ${BATAS_MATERI.totalByte / 1_000_000} MB). Delete old materials first.`);
    }
    if (m.id) {
      const ubah = m.berkas !== undefined;
      const [r] = await tx<{ id: number; isi: boolean }[]>`
        UPDATE produk_materi SET topik = ${topik}, teks = ${teks}, diubah = ${t},
               berkas = CASE WHEN ${ubah} THEN ${berkas}::bytea ELSE berkas END,
               jenis = CASE WHEN ${ubah} THEN ${j?.jenis ?? null}::text ELSE jenis END,
               mime = CASE WHEN ${ubah} THEN ${j?.mime ?? null}::text ELSE mime END,
               nama_berkas = CASE WHEN ${ubah} THEN ${berkas ? namaAsli : null}::text ELSE nama_berkas END,
               ukuran = CASE WHEN ${ubah} THEN ${berkas?.length ?? 0}::int ELSE ukuran END
         WHERE id = ${m.id} AND number_id = ${numberId} AND produk_id = ${m.produkId}
        RETURNING id, (berkas IS NOT NULL OR teks <> '') AS isi`;
      if (!r) throw new MateriError("Materi tidak ditemukan.", "Material not found.");
      // Transaksi dibatalkan: materi tanpa teks dan tanpa berkas tidak ada gunanya.
      if (!r.isi) throw new MateriError("Isi teks jawaban atau unggah berkas.", "Fill in the answer text or upload a file.");
      return r.id;
    }
    if (!berkas && !teks) throw new MateriError("Isi teks jawaban atau unggah berkas.", "Fill in the answer text or upload a file.");
    const [{ n, maks }] = await tx<{ n: number; maks: number }[]>`
      SELECT COUNT(*)::int AS n, COALESCE(MAX(urutan), 0)::int AS maks FROM produk_materi WHERE produk_id = ${m.produkId}`;
    if (n >= BATAS_MATERI.perProduk) throw new MateriError(`Satu item maksimal ${BATAS_MATERI.perProduk} materi.`, `An item can have at most ${BATAS_MATERI.perProduk} materials.`);
    const [r] = await tx<{ id: number }[]>`
      INSERT INTO produk_materi (produk_id, number_id, topik, teks, jenis, mime, nama_berkas, ukuran, berkas, urutan, dibuat, diubah)
      VALUES (${m.produkId}, ${numberId}, ${topik}, ${teks}, ${j?.jenis ?? null}, ${j?.mime ?? null}, ${berkas ? namaAsli : null}, ${berkas?.length ?? 0}, ${berkas}, ${maks + 1}, ${t}, ${t})
      RETURNING id`;
    return r.id;
  }) as Promise<number>;
}

export async function hapusMateri(numberId: number, id: number): Promise<void> {
  const sql = await db();
  await sql`DELETE FROM produk_materi WHERE id = ${id} AND number_id = ${numberId}`;
}

/** Geser materi satu posisi di dalam itemnya. */
export async function geserMateri(numberId: number, id: number, arah: -1 | 1): Promise<void> {
  const sql = await db();
  await sql.begin(async (tx) => {
    const [m] = await tx<{ produk_id: number }[]>`SELECT produk_id FROM produk_materi WHERE id = ${id} AND number_id = ${numberId}`;
    if (!m) return;
    const urut = (await tx<{ id: number }[]>`SELECT id FROM produk_materi WHERE produk_id = ${m.produk_id} ORDER BY urutan, id FOR UPDATE`).map((r) => r.id);
    const i = urut.indexOf(id);
    const j = i + arah;
    if (i < 0 || j < 0 || j >= urut.length) return;
    [urut[i], urut[j]] = [urut[j], urut[i]];
    for (const [k, mid] of urut.entries()) await tx`UPDATE produk_materi SET urutan = ${k + 1} WHERE id = ${mid}`;
  });
}

/** Isi berkas satu materi (pratinjau dashboard & Uji bot); pemanggil memeriksa hak akses lewat numberId. */
export async function berkasMateri(id: number): Promise<{ numberId: number; data: Buffer; mime: string; jenis: JenisMateri; diubah: number } | undefined> {
  const sql = await db();
  const [r] = await sql<{ number_id: number; berkas: Buffer | null; mime: string | null; jenis: JenisMateri | null; diubah: number }[]>`
    SELECT number_id, berkas, mime, jenis, diubah FROM produk_materi WHERE id = ${id}`;
  return r?.berkas && r.mime && r.jenis ? { numberId: r.number_id, data: r.berkas, mime: r.mime, jenis: r.jenis, diubah: r.diubah } : undefined;
}

/** Isi berkas beberapa materi milik nomor ini sekaligus (satu query), untuk dikirim ke WhatsApp. */
export async function isiBerkas(numberId: number, ids: number[]): Promise<Map<number, Buffer>> {
  if (!ids.length) return new Map();
  const sql = await db();
  const baris = await sql<{ id: number; berkas: Buffer }[]>`
    SELECT id, berkas FROM produk_materi WHERE number_id = ${numberId} AND id IN ${sql(ids)} AND berkas IS NOT NULL`;
  return new Map(baris.map((b) => [b.id, b.berkas]));
}

/** Hitung materi yang terkirim (tampil di dashboard: mana yang paling sering diminta). */
export async function catatMateriTerkirim(ids: number[]): Promise<void> {
  if (!ids.length) return;
  const sql = await db();
  await sql`UPDATE produk_materi SET dikirim_n = dikirim_n + 1 WHERE id IN ${sql(ids)}`;
}

// ---------- Sapaan pertama untuk lead ----------

/** Pengaturan sapaan nomor ini (dipegang 60 dtk; dibaca hanya saat chat baru masuk). */
export async function ambilSapaan(numberId: number): Promise<SapaanIklan> {
  const c = cacheSapaan.get(numberId);
  if (c && Date.now() - c.at < 60_000) return c.s;
  const sql = await db();
  const [r] = await sql<SapaanIklan[]>`SELECT aktif, cakupan, teks, pilihan, materi FROM sapaan_iklan WHERE number_id = ${numberId}`;
  const s = r ? { ...r, materi: [...r.materi] } : SAPAAN_KOSONG;
  cacheSapaan.set(numberId, { at: Date.now(), s });
  return s;
}

export async function simpanSapaan(numberId: number, s: SapaanIklan): Promise<void> {
  const teks = s.teks.trim().slice(0, MAKS_TEKS_SAPAAN);
  if (s.aktif && teks.length < 5) throw new MateriError("Tulis teks sapaan dulu (minimal 5 karakter).", "Write the greeting text first (at least 5 characters).");
  const cakupan = s.cakupan === "semua" ? "semua" : "iklan";
  const sql = await db();
  // Hanya materi milik nomor ini yang disimpan.
  const ids = s.materi.filter((x) => Number.isInteger(x) && x > 0).slice(0, BATAS_MATERI.perBalasan);
  const sah = ids.length ? (await sql<{ id: number }[]>`SELECT id FROM produk_materi WHERE number_id = ${numberId} AND id IN ${sql(ids)}`).map((r) => r.id) : [];
  const materi = ids.filter((x) => sah.includes(x));
  await sql`
    INSERT INTO sapaan_iklan (number_id, aktif, cakupan, teks, pilihan, materi, diubah)
    VALUES (${numberId}, ${s.aktif}, ${cakupan}, ${teks}, ${s.pilihan}, ${materi}, ${sekarang()})
    ON CONFLICT (number_id) DO UPDATE SET aktif = EXCLUDED.aktif, cakupan = EXCLUDED.cakupan, teks = EXCLUDED.teks,
      pilihan = EXCLUDED.pilihan, materi = EXCLUDED.materi, diubah = EXCLUDED.diubah`;
  cacheSapaan.delete(numberId);
}

/** Sapaan terkirim satu kali lagi (statistik kecil di kartu pengaturan). */
export async function catatSapaanTerkirim(numberId: number): Promise<void> {
  const sql = await db();
  await sql`UPDATE sapaan_iklan SET terkirim_n = terkirim_n + 1 WHERE number_id = ${numberId}`;
}

export async function jumlahSapaanTerkirim(numberId: number): Promise<number> {
  const sql = await db();
  const [r] = await sql<{ n: number }[]>`SELECT terkirim_n AS n FROM sapaan_iklan WHERE number_id = ${numberId}`;
  return r?.n ?? 0;
}

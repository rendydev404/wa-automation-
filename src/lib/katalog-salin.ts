import "server-only";
import { db, sekarang } from "./db";
import { BATAS_KATALOG, BATAS_MATERI } from "./katalog-def";
import { statusPintar } from "./katalog-pintar";
import { nomorMilik } from "./numbers";

/**
 * Salin isi katalog (produk + fotonya, dan materi Katalog Pintar beserta berkasnya) dari satu nomor ke nomor lain
 * di akun yang sama. Foto & berkas disalin di dalam PostgreSQL (INSERT ... SELECT), tidak lewat server aplikasi:
 * video 16 MB pun tidak pernah dimuat ke memori Node.
 */

export class SalinError extends Error {
  en?: string;
  constructor(message: string, en?: string) {
    super(message);
    this.en = en;
  }
}

/** Nomor tujuan yang bisa dipilih di dialog salin. */
export interface TujuanSalin {
  id: number;
  label: string;
  wa: string | null;
  jumlah: number;
  /** Katalog Pintar aktif di nomor tujuan: materi jawaban ikut disalin. */
  pintar: boolean;
  /** Nama produk yang sudah ada (huruf kecil, tanpa spasi tepi): untuk menandai "sudah ada" di dialog. */
  nama: string[];
}

export interface HasilSalin {
  baru: number;
  diperbarui: number;
  dilewati: number;
  materi: number;
}

const kunciNama = (s: string) => s.trim().toLowerCase();

/** Nomor lain milik pemilik nomor `dari`, dengan jumlah & nama produknya (satu query untuk semua nomor). */
export async function daftarTujuanSalin(dari: number, pemilik: number): Promise<TujuanSalin[]> {
  const lain = (await nomorMilik(pemilik)).filter((n) => n.id !== dari);
  if (!lain.length) return [];
  const sql = await db();
  const [baris, pintar] = await Promise.all([
    sql<{ number_id: number; nama: string[] }[]>`
      SELECT number_id, array_agg(lower(btrim(nama))) AS nama FROM produk WHERE number_id IN ${sql(lain.map((n) => n.id))} GROUP BY number_id`,
    Promise.all(lain.map((n) => statusPintar(n.id))), // dari cache nomor + cache akun 60 dtk, tanpa query per nomor
  ]);
  const per = new Map(baris.map((b) => [b.number_id, b.nama]));
  return lain.map((n, i) => {
    const nama = per.get(n.id) ?? [];
    return { id: n.id, label: n.label || n.nama_wa || (n.wa_id ? `+${n.wa_id}` : `Nomor ${n.id}`), wa: n.wa_id, jumlah: nama.length, pintar: pintar[i].aktif, nama };
  });
}

/**
 * Salin produk `ids` dari nomor `dari` ke nomor `ke` dalam satu transaksi. Produk yang namanya sudah ada di tujuan
 * diperbarui (`timpa`) atau dilewati. `materi` = materi jawaban ikut disalin (tujuan punya Katalog Pintar aktif).
 * Pemanggil sudah memastikan kedua nomor milik akun yang sama.
 */
export async function salinKatalog(dari: number, ke: number, ids: number[], opsi: { timpa: boolean; materi: boolean }): Promise<HasilSalin> {
  if (dari === ke) throw new SalinError("Nomor tujuan sama dengan nomor asal.", "The target number is the same as the source.");
  const pilih = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))].slice(0, BATAS_KATALOG.produk);
  if (!pilih.length) throw new SalinError("Pilih minimal satu produk.", "Choose at least one product.");
  const sql = await db();
  const t = sekarang();
  return sql.begin(async (tx) => {
    // Dua penyalinan ke nomor yang sama tidak boleh berjalan bersamaan (batas jumlah & ruang berkas dihitung di sini).
    await tx`SELECT pg_advisory_xact_lock(7311, ${ke})`;
    const [asal, ada, [ruang]] = await Promise.all([
      tx<{ id: number; nama: string; ukuran: number }[]>`
        SELECT p.id, p.nama, COALESCE(SUM(m.ukuran), 0)::bigint AS ukuran
          FROM produk p LEFT JOIN produk_materi m ON m.produk_id = p.id
         WHERE p.number_id = ${dari} AND p.id IN ${tx(pilih)}
         GROUP BY p.id ORDER BY p.urutan, p.id`,
      tx<{ id: number; nama: string; ukuran: number }[]>`
        SELECT p.id, p.nama, COALESCE(SUM(m.ukuran), 0)::bigint AS ukuran
          FROM produk p LEFT JOIN produk_materi m ON m.produk_id = p.id
         WHERE p.number_id = ${ke} GROUP BY p.id`,
      tx<{ total: number; maks: number }[]>`
        SELECT (SELECT COALESCE(SUM(ukuran), 0)::bigint FROM produk_materi WHERE number_id = ${ke}) AS total,
               (SELECT COALESCE(MAX(urutan), 0)::int FROM produk WHERE number_id = ${ke}) AS maks`,
    ]);
    if (!asal.length) throw new SalinError("Produk yang dipilih tidak ditemukan.", "The selected products weren't found.");

    const perNama = new Map<string, { id: number; ukuran: number }>();
    for (const p of ada) if (!perNama.has(kunciNama(p.nama))) perNama.set(kunciNama(p.nama), p);
    const baru: { id: number; nama: string; ukuran: number }[] = [];
    const pasang: { src: number; tgt: number; ukuranLama: number }[] = [];
    const dipakai = new Set<number>();
    let dilewati = 0;
    for (const p of asal) {
      const lawan = perNama.get(kunciNama(p.nama));
      if (!lawan) baru.push(p);
      else if (opsi.timpa && !dipakai.has(lawan.id)) {
        dipakai.add(lawan.id);
        pasang.push({ src: p.id, tgt: lawan.id, ukuranLama: lawan.ukuran });
      } else dilewati++;
    }

    const sisaSlot = BATAS_KATALOG.produk - ada.length;
    if (baru.length > sisaSlot)
      throw new SalinError(
        `Katalog nomor tujuan hanya muat ${Math.max(0, sisaSlot)} produk lagi (maksimal ${BATAS_KATALOG.produk}). Kurangi pilihan atau hapus produk lama di sana.`,
        `The target catalog only has room for ${Math.max(0, sisaSlot)} more products (max ${BATAS_KATALOG.produk}). Pick fewer or delete old products there.`,
      );
    if (opsi.materi) {
      const tambah = [...baru, ...pasang.map((x) => asal.find((p) => p.id === x.src)!)].reduce((n, p) => n + Number(p.ukuran), 0);
      const lepas = opsi.timpa ? pasang.reduce((n, x) => n + Number(x.ukuranLama), 0) : 0;
      if (Number(ruang.total) - lepas + tambah > BATAS_MATERI.totalByte)
        throw new SalinError(
          `Ruang berkas nomor tujuan tidak cukup (maksimal ${BATAS_MATERI.totalByte / 1_000_000} MB). Kurangi pilihan atau hapus materi lama di sana.`,
          `The target number doesn't have enough file space (max ${BATAS_MATERI.totalByte / 1_000_000} MB). Pick fewer or delete old materials there.`,
        );
    }

    // Produk baru: urutan = setelah produk terakhir di tujuan, mengikuti urutan di nomor asal.
    const peta: { src: number; tgt: number }[] = [];
    if (baru.length) {
      const idBaru = baru.map((p) => p.id);
      const masuk = await tx<{ id: number; urutan: number }[]>`
        INSERT INTO produk (number_id, nama, harga, deskripsi, tersedia, foto, foto_mime, urutan, created_at, updated_at)
        SELECT ${ke}, p.nama, p.harga, p.deskripsi, p.tersedia, p.foto, p.foto_mime, ${ruang.maks} + x.ord, ${t}, ${t}
          FROM unnest(${idBaru}::int[]) WITH ORDINALITY AS x(id, ord)
          JOIN produk p ON p.id = x.id AND p.number_id = ${dari}
        RETURNING id, urutan`;
      for (const r of masuk) peta.push({ src: idBaru[r.urutan - ruang.maks - 1], tgt: r.id });
    }
    if (pasang.length) {
      const src = pasang.map((x) => x.src);
      const tgt = pasang.map((x) => x.tgt);
      await tx`
        UPDATE produk t SET nama = s.nama, harga = s.harga, deskripsi = s.deskripsi, tersedia = s.tersedia,
               foto = s.foto, foto_mime = s.foto_mime, updated_at = ${t}
          FROM unnest(${src}::int[], ${tgt}::int[]) AS x(src, tgt)
          JOIN produk s ON s.id = x.src AND s.number_id = ${dari}
         WHERE t.id = x.tgt AND t.number_id = ${ke}`;
      if (opsi.materi) await tx`DELETE FROM produk_materi WHERE number_id = ${ke} AND produk_id IN ${tx(tgt)}`;
      peta.push(...pasang.map(({ src, tgt }) => ({ src, tgt })));
    }
    let materi = 0;
    if (opsi.materi && peta.length) {
      const r = await tx`
        INSERT INTO produk_materi (produk_id, number_id, topik, teks, jenis, mime, nama_berkas, ukuran, berkas, urutan, dibuat, diubah)
        SELECT x.tgt, ${ke}, m.topik, m.teks, m.jenis, m.mime, m.nama_berkas, m.ukuran, m.berkas, m.urutan, ${t}, ${t}
          FROM unnest(${peta.map((x) => x.src)}::int[], ${peta.map((x) => x.tgt)}::int[]) AS x(src, tgt)
          JOIN produk_materi m ON m.produk_id = x.src AND m.number_id = ${dari}`;
      materi = r.count;
    }
    return { baru: baru.length, diperbarui: pasang.length, dilewati, materi };
  }) as Promise<HasilSalin>;
}

/**
 * Funnel Lead: bagian murni (tanpa I/O), aman di server maupun klien. Empat tahap tetap berurutan; namanya boleh diganti
 * per nomor (numbers.funnel_nama). Tahap dinilai AI utama lewat tag <tahap> di jawaban yang sama dengan <minat>
 * (tanpa panggilan AI tambahan) dan hanya naik. Alurnya di src/lib/funnel.ts.
 */

export const JUMLAH_TAHAP = 4;
export const TAHAP_BAWAAN = ["Inquiry", "Consultation", "Trial", "Paid"] as const;
export const MAKS_NAMA_TAHAP = 24;

/** Keterangan singkat tiap tahap untuk tampilan (kartu rekap & form nama). */
export const KETERANGAN_TAHAP = [
  "Baru menghubungi, kebutuhannya belum digali",
  "Sudah tanya-jawab soal kebutuhan & keseriusannya",
  "Sudah sepakat jadwal trial / demo / kunjungan",
  "Sudah melakukan pembayaran pertama",
] as const;

/** Nama tahap yang dipakai (bawaan bila kosong). */
export function namaTahap(simpan: readonly (string | null)[] | null | undefined): string[] {
  return TAHAP_BAWAAN.map((b, i) => simpan?.[i]?.trim() || b);
}

/**
 * Rapikan isian nama tahap dari form: dipangkas, tanpa baris baru/kurung sudut (masuk ke prompt AI), maks
 * MAKS_NAMA_TAHAP karakter. Mengembalikan null bila sama dengan bawaan (disimpan sebagai NULL).
 */
export function rapikanNamaTahap(isian: unknown): string[] | null {
  const daftar = Array.isArray(isian) ? isian : [];
  const nama = TAHAP_BAWAAN.map((b, i) => {
    const t = String(daftar[i] ?? "")
      .replace(/[<>\r\n\t]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, MAKS_NAMA_TAHAP);
    return t || b;
  });
  return nama.every((n, i) => n === TAHAP_BAWAAN[i]) ? null : nama;
}

/** Aturan tahap untuk pesan sistem AI; ditaruh tepat sesudah aturan penilaian pesan (prospek-def.ts ATURAN_NILAI). */
export function aturanFunnel(nama: readonly string[]): string {
  const [n1, n2, n3, n4] = namaTahap(nama);
  return `<tahap_funnel>
Nomor ini melacak tahap calon pelanggan. Khusus bila nilainya prospek, tulis LANGSUNG sesudah tag minat satu tag tahap berisi angka tahap TERTINGGI yang sudah dicapai SELURUH percakapan ini (bukan hanya pesan terakhir), contoh: <nilai>prospek</nilai><minat>hangat</minat><tahap>2</tahap>
<tahap>1</tahap> = ${n1}: baru menghubungi atau bertanya umum; belum ada tanya-jawab soal kebutuhannya.
<tahap>2</tahap> = ${n2}: sudah ada tanya-jawab dua arah: ia menjawab pertanyaanmu atau menjelaskan kebutuhan, tujuan, preferensi, atau jadwal yang ia mau.
<tahap>3</tahap> = ${n3}: ia sudah booking atau menyepakati jadwal ${n3} (hari/tanggal/jam yang jelas), atau ${n3}-nya sudah berlangsung tetapi ia belum membayar.
<tahap>4</tahap> = ${n4}: ia sudah membayar: mengirim bukti bayar atau bilang sudah transfer/sudah bayar.
Tahap tidak pernah turun: yang pernah tercapai tetap dihitung walau obrolannya berubah. Ragu antara dua tahap = pilih yang lebih rendah.
</tahap_funnel>`;
}

export interface RekapFunnel {
  /** Jumlah kontak yang SEKARANG berada di tiap tahap (indeks 0 = tahap 1). */
  per: number[];
  total: number;
}

/** Kontak yang sudah SAMPAI tahap ke-i atau lebih (kumulatif), dari jumlah per tahap. */
export const sampaiTahap = (per: readonly number[]): number[] => per.map((_, i) => per.slice(i).reduce((a, b) => a + b, 0));

/** Persen bulat a dari b (null bila b = 0). */
export const persenDari = (a: number, b: number): number | null => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** Pilihan periode rekap (hari; 0 = semua). */
export const PERIODE_FUNNEL = [7, 30, 90, 0] as const;
export type PeriodeFunnel = (typeof PERIODE_FUNNEL)[number];
export const periodeSah = (x: unknown): PeriodeFunnel => {
  const n = Number(x);
  return (PERIODE_FUNNEL as readonly number[]).includes(n) ? (n as PeriodeFunnel) : 30;
};

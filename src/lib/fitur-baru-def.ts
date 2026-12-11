/**
 * Pengumuman fitur baru untuk pengguna lama: kartu sekali tampil di dasbor + notifikasi lonceng, lalu tombolnya
 * membuka halaman tujuan dan memutar tur sorotan fitur itu (tur.tsx). Murni data, aman di server maupun klien.
 *
 * Menambah pengumuman: tulis satu entri di FITUR_BARU (paling baru di atas). Yang ditampilkan hanya satu, yang
 * pertama memenuhi syarat dan belum dilihat. "Dilihat" = `baru:<kode>` atau nama turnya ada di users.tur_selesai.
 */

export interface Teks {
  id: string;
  en: string;
}

export interface FiturBaru {
  kode: string;
  /** Detik epoch fitur dirilis. Akun yang dibuat sesudahnya tidak diberi pengumuman (fiturnya sudah ada sejak daftar). */
  rilis: number;
  /** Lama pengumuman berlaku sejak rilis (hari); lewat dari ini tidak ditampilkan lagi. */
  berlakuHari: number;
  judul: Teks;
  isi: Teks;
  /** Nama tur sorotan yang diputar di halaman tujuan (TUR_SAH di actions.ts). */
  tur: string;
  /**
   * Halaman tujuan. `nomor-qr` = tab Pengaturan nomor pertama yang tersambung lewat scan QR (pengguna tanpa nomor itu
   * dilewati); `nomor-katalog` = tab Katalog nomor pertama.
   */
  tujuan: "nomor-qr" | "nomor-katalog";
  /**
   * Hanya untuk akun yang memenuhi syarat ini (mis. diizinkan staf). Fitur bersyarat juga diumumkan ke akun yang dibuat
   * sesudah rilis, karena aksesnya baru diberikan belakangan.
   */
  syarat?: "katalog-pintar" | "salin-katalog";
}

export const FITUR_BARU: readonly FiturBaru[] = [
  {
    kode: "salin-katalog",
    rilis: Math.floor(Date.UTC(2026, 11, 10, 17, 0) / 1000), // 11 Des 2026 00.00 WIB
    berlakuHari: 60,
    judul: { id: "Baru: salin katalog ke nomor WhatsApp lain", en: "New: copy your catalog to another WhatsApp number" },
    isi: {
      id: "Produk, foto, dan materi jawaban (brosur, video, PDF) di satu nomor kini bisa disalin ke nomor lain di akun Anda sekaligus. Pilih nomor tujuan dan produknya, selesai tanpa unggah ulang.",
      en: "Products, photos, and answer materials (brochures, videos, PDFs) on one number can now be copied to your other numbers at once. Pick the target numbers and products, no re-uploading needed.",
    },
    tur: "salin-katalog",
    tujuan: "nomor-katalog",
    syarat: "salin-katalog",
  },
  {
    kode: "katalog-pintar",
    rilis: Math.floor(Date.UTC(2026, 11, 5, 7, 0) / 1000), // 5 Des 2026 14.00 WIB
    berlakuHari: 120,
    judul: { id: "Baru: Katalog Pintar sudah aktif di akun Anda", en: "New: Smart Catalog is now active on your account" },
    isi: {
      id: "AI kini bisa mengirim brosur, video, dan PDF per produk sesuai pertanyaan pelanggan, menyapa lead dari iklan Meta secara otomatis, dan melaporkan prospek hangat & panas ke Telegram Anda.",
      en: "AI can now send brochures, videos, and PDFs per product based on the customer's question, greet Meta ad leads automatically, and report warm & hot leads to your Telegram.",
    },
    tur: "katalog-pintar",
    tujuan: "nomor-katalog",
    syarat: "katalog-pintar",
  },
  {
    kode: "kontak-tersimpan",
    rilis: Math.floor(Date.UTC(2026, 10, 24, 7, 0) / 1000), // 24 Nov 2026 14.00 WIB
    berlakuHari: 45,
    judul: { id: "Baru: AI tidak membalas kontak yang tersimpan di HP", en: "New: AI can skip contacts saved on your phone" },
    isi: {
      id: "Chat dari keluarga, teman, atau supplier yang Anda simpan di HP bisa Anda balas sendiri, sementara AI tetap melayani nomor baru. Anda juga bisa memilih kontak yang tetap dibalas AI.",
      en: "Chats from family, friends, or suppliers saved on your phone can be yours to answer, while the AI keeps serving new numbers. You can also pick contacts the AI should still reply to.",
    },
    tur: "kontak",
    tujuan: "nomor-qr",
  },
];

export const KUNCI_LIHAT = (kode: string) => `baru:${kode}`;

/** Jalur halaman tujuan (tanpa awalan bahasa); `?tur=` memutar turnya begitu halaman tampil. */
export const jalurFiturBaru = (f: FiturBaru, numberId: number) => `/nomor/${numberId}?tur=${encodeURIComponent(f.tur)}#${f.tujuan === "nomor-katalog" ? "katalog" : "pengaturan"}`;

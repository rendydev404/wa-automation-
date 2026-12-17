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
   * dilewati); `nomor-katalog` = tab Katalog nomor pertama; `nomor-statistik` = kartu statistik nomor pertama.
   */
  tujuan: "nomor-qr" | "nomor-katalog" | "nomor-funnel" | "nomor-statistik";
  /**
   * Hanya untuk akun yang memenuhi syarat ini (mis. diizinkan staf). Fitur bersyarat juga diumumkan ke akun yang dibuat
   * sesudah rilis, karena aksesnya baru diberikan belakangan.
   */
  syarat?: "katalog-pintar" | "salin-katalog" | "funnel";
}

export const FITUR_BARU: readonly FiturBaru[] = [
  {
    kode: "periode-nomor",
    rilis: Math.floor(Date.UTC(2026, 11, 17, 2, 0) / 1000), // 17 Des 2026 09.00 WIB
    berlakuHari: 60,
    judul: { id: "Baru: lihat statistik nomor per periode + jumlah prospek", en: "New: number stats by period + prospect count" },
    isi: {
      id: "Di halaman nomor, pilih Hari ini, Kemarin, 7 hari, 30 hari, Bulan ini, atau tanggal sendiri. Angka pesan masuk, balasan AI, pelanggan, dan prospek Hot/Warm/Cold ikut berubah, lengkap dengan perbandingan periode sebelumnya.",
      en: "On the number page, pick Today, Yesterday, 7 days, 30 days, This month, or your own dates. Incoming messages, AI replies, customers, and Hot/Warm/Cold prospects follow, compared with the previous period.",
    },
    tur: "periode",
    tujuan: "nomor-statistik",
  },
  {
    kode: "funnel",
    rilis: Math.floor(Date.UTC(2026, 11, 14, 7, 0) / 1000), // 14 Des 2026 14.00 WIB
    berlakuHari: 120,
    judul: { id: "Baru: Funnel Lead sudah aktif di nomor Anda", en: "New: Lead Funnel is now active on your number" },
    isi: {
      id: "Setiap calon pelanggan kini punya tahap Inquiry → Consultation → Trial → Paid yang dinilai AI otomatis dari chat. Lihat jumlahnya per tahap dan ekspor chat beserta labelnya ke CSV.",
      en: "Every lead now has an Inquiry → Consultation → Trial → Paid stage set automatically by the AI from the chat. See the count per stage and export chats with their labels to CSV.",
    },
    tur: "funnel",
    tujuan: "nomor-funnel",
    syarat: "funnel",
  },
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
export const jalurFiturBaru = (f: FiturBaru, numberId: number) => `/nomor/${numberId}?tur=${encodeURIComponent(f.tur)}#${f.tujuan === "nomor-katalog" ? "katalog" : f.tujuan === "nomor-funnel" ? "funnel" : f.tujuan === "nomor-statistik" ? "koneksi" : "pengaturan"}`;

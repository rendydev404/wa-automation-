/**
 * WhatsApp resmi untuk CRM internal lewat SendWia (REST API v2): template per keadaan akun & aturan jendela 24 jam.
 * Murni (tanpa I/O): dipakai server, komponen klien, dan uji.
 *
 * Template dikirim otomatis (crm-wa-otomatis.ts); balasannya dijawab AI ChatGerCep.
 */
import { type DataPesanCrm, type KeadaanCrm, KEADAAN_CRM, namaSapaan, sebutPaket } from "./crm-def";
import { tanggal } from "./format";
import { MEREK } from "./merek";

/** Di luar 24 jam sejak pesan masuk terakhir, WhatsApp resmi hanya menerima template. */
export const JENDELA_DETIK = 24 * 3600;
export const jendelaBuka = (masukPada: number | null, kini: number): boolean => masukPada !== null && kini - masukPada < JENDELA_DETIK;

export const MAKS_BALASAN = 4096;
/** Pagar biaya satu balasan teks (Rp); template memakai harga yang dilihat staf di dialog. */
export const MAKS_BIAYA_BALASAN = 700;
/** Harga template di atas ini ditolak walau disetujui di dialog (salah konfigurasi / kurs). */
export const MAKS_BIAYA_TEMPLAT = 5_000;

export const KATEGORI_TEMPLAT = ["MARKETING", "UTILITY"] as const;

export interface TemplatCrm {
  /** Nama di Meta. Isi berubah = naikkan versinya (template lama di Meta tidak ikut berubah). */
  metaNama: string;
  nama: string;
  kategori: (typeof KATEGORI_TEMPLAT)[number];
  /** Variabel {{var1}}.. tidak boleh di awal/akhir isi (aturan Meta). */
  isi: string;
  contoh: string[];
  nilai: (d: DataPesanCrm) => string[];
}

/** Variabel template Meta: satu baris, tanpa tab, tanpa 4+ spasi berurutan, tidak kosong. */
const rapi = (s: string, cadangan = "-"): string => s.replace(/\s+/g, " ").trim().slice(0, 60) || cadangan;
const sapa = (d: DataPesanCrm): string => rapi(namaSapaan(d.nama), "Kak");
const tgl = (t: number | null): string => (t ? tanggal(t) : "beberapa hari lalu");

const buat = (k: KeadaanCrm, nama: string, kategori: TemplatCrm["kategori"], isi: string, contoh: string[], nilai: TemplatCrm["nilai"]): TemplatCrm => ({
  metaNama: `cg_crm_${k}_v1`,
  nama: `CRM ${nama}`,
  kategori,
  isi,
  contoh,
  nilai,
});

const AWAL = `Halo {{var1}}, kami dari tim ${MEREK}.`;

export const TEMPLAT_CRM: Record<KeadaanCrm, TemplatCrm> = {
  gagal_bayar: buat(
    "gagal_bayar", "gagal bayar", "UTILITY",
    `${AWAL}\n\nPembayaran {{var2}} tanggal {{var3}} belum berhasil. Kalau ada kendala di metode bayarnya, balas pesan ini. Kami bantu cek atau kirimkan cara bayar lain.`,
    ["Budi", "paket Starter", "18 Des 2026"],
    (d) => [sapa(d), rapi(sebutPaket(d.paket)), tgl(d.tagihanPada)],
  ),
  mau_habis: buat(
    "mau_habis", "paket mau habis", "UTILITY",
    `${AWAL}\n\nMasa aktif {{var2}} akan berakhir pada {{var3}}. Supaya AI tetap membalas chat pelanggan, perpanjang dari menu Langganan di dasbor. Balas pesan ini kalau butuh bantuan.`,
    ["Budi", "paket Starter", "21 Des 2026"],
    (d) => [sapa(d), rapi(sebutPaket(d.paket)), d.sampai ? tanggal(d.sampai) : "beberapa hari lagi"],
  ),
  trial_habis: buat(
    "trial_habis", "trial habis", "MARKETING",
    `${AWAL}\n\nFree trial Anda sudah selesai, jadi AI berhenti membalas chat pelanggan. Gimana hasilnya selama trial? Balas pesan ini, kami bantu pilihkan paket yang pas dengan jumlah chat usaha Anda.`,
    ["Budi"],
    (d) => [sapa(d)],
  ),
  belum_scan: buat(
    "belum_scan", "belum scan QR", "MARKETING",
    `${AWAL}\n\nTerima kasih sudah daftar sejak {{var2}}. Kami lihat WhatsApp Anda belum disambungkan. Ada kendala waktu scan QR? Balas pesan ini, kami pandu langkahnya.`,
    ["Budi", "18 Des 2026"],
    (d) => [sapa(d), tgl(d.daftarPada)],
  ),
  paket_habis: buat(
    "paket_habis", "paket berakhir", "MARKETING",
    `${AWAL}\n\nMasa aktif {{var2}} sudah berakhir sejak {{var3}}, jadi AI belum membalas chat pelanggan lagi. Boleh tahu ada yang kurang? Balas pesan ini kalau mau aktif lagi, kami bantu prosesnya.`,
    ["Budi", "paket Starter", "18 Des 2026"],
    (d) => [sapa(d), rapi(sebutPaket(d.paket)), tgl(d.sampai)],
  ),
  trial: buat(
    "trial", "trial berjalan", "MARKETING",
    `${AWAL}\n\nGimana pengalaman pakai AI sejauh ini? Kalau ada yang mau diatur, seperti jawaban AI, Informasi Usaha, atau katalog, balas pesan ini. Kami bantu.`,
    ["Budi"],
    (d) => [sapa(d)],
  ),
  berlangganan: buat(
    "berlangganan", "berlangganan", "MARKETING",
    `${AWAL}\n\nTerima kasih sudah pakai {{var2}}. Apakah AI sudah membalas pelanggan sesuai harapan? Kalau ada yang perlu disesuaikan, balas pesan ini.`,
    ["Budi", "paket Starter"],
    (d) => [sapa(d), rapi(sebutPaket(d.paket))],
  ),
};

export const FOOTER_TEMPLAT = "Balas STOP untuk berhenti";

/** Isi template dengan variabel terisi: persis yang diterima pelanggan (tanpa footer). */
export const isiTemplat = (t: TemplatCrm, nilai: string[]): string => t.isi.replace(/\{\{var(\d+)\}\}/g, (_, n: string) => nilai[Number(n) - 1] ?? "");

/** Nilai -> komponen body format Meta yang diminta SendWia. */
export const komponenTemplat = (nilai: string[]) => [{ type: "body", parameters: nilai.map((text) => ({ type: "text", text })) }];

export const keadaanDariMeta = (metaNama: unknown): KeadaanCrm | null => KEADAAN_CRM.find((k) => TEMPLAT_CRM[k].metaNama === metaNama) ?? null;

export type StatusPesanCrm = "terima" | "mengirim" | "terkirim" | "sampai" | "dibaca" | "gagal";
const URUT: Record<string, number> = { mengirim: 0, terkirim: 1, sampai: 2, dibaca: 3 };
export const statusDariSendwia = (s: unknown): StatusPesanCrm | null =>
  s === "sent" ? "terkirim" : s === "delivered" ? "sampai" : s === "read" ? "dibaca" : s === "failed" ? "gagal" : null;
/** Webhook status bisa datang tidak berurutan: status tidak pernah mundur; gagal hanya bila belum sampai. */
export const statusNaik = (lama: string, baru: StatusPesanCrm): boolean =>
  baru === "gagal" ? lama === "mengirim" || lama === "terkirim" : lama === "gagal" ? false : (URUT[baru] ?? -1) > (URUT[lama] ?? 99);

/** Bentuk yang dikirim ke browser. */
export interface ChatCrm {
  id: number;
  telepon: string;
  nama: string;
  userId: number | null;
  terakhirPada: number;
  terakhirTeks: string;
  terakhirMasuk: boolean;
  masukPada: number | null;
  belum: number;
  berhenti: boolean;
  /** Pernah menolak dihubungi: tidak disapa otomatis lagi. */
  janganSapa: boolean;
}
export interface PesanCrm {
  id: number;
  masuk: boolean;
  jenis: string;
  teks: string;
  mediaUrl: string | null;
  status: StatusPesanCrm;
  galat: string | null;
  biaya: number | null;
  /** Dikirim sistem (template otomatis / jawaban AI), bukan staf. */
  otomatis: boolean;
  oleh: string | null;
  pada: number;
}
export interface DataInbox {
  versi: string;
  kini: number;
  chat: ChatCrm[];
  /** Pesan chat yang dibuka (lama -> baru); null = tidak ada chat dibuka. */
  pesan: PesanCrm[] | null;
  buka: ChatCrm | null;
}
export interface PratinjauTemplat {
  keadaan: KeadaanCrm;
  nama: string;
  telepon: string;
  isi: string;
  footer: string;
  boleh: boolean;
  alasan: string | null;
  /** Kode alasan dari SendWia (atau template_missing / harga); null = boleh. */
  kode: string | null;
  /** Rupiah termasuk PPN; null = tidak diketahui. */
  harga: number | null;
  gratis: boolean;
  saldo: number | null;
  uji: boolean;
}

// ---------- Pindah ke nomor CS ----------

/**
 * Jawaban atas balasan pertama: tautan ke nomor CS (jalur QR, gratis). Pelanggan yang menekannya = ia yang chat duluan ke
 * nomor CS, jadi tidak berisiko blokir.
 */
export const pesanPindah = (tautan: string): string =>
  `Terima kasih sudah membalas, kak. Biar lebih cepat, lanjut di nomor CS ${MEREK} ini ya. Tinggal tekan tautannya lalu kirim, langsung kami bantu:\n\n${tautan}`;

// ---------- Kirim otomatis ----------

export interface SetelanOtomatis {
  aktif: boolean;
  /** Keadaan akun yang disapa otomatis. */
  keadaan: KeadaanCrm[];
  batasHari: number;
  /** Rupiah per hari untuk semua pesan keluar nomor ini (template + balasan AI). Template berhenti saat tercapai. */
  anggaranHari: number;
  /** Jam WIB [mulai, akhir). */
  jamMulai: number;
  jamAkhir: number;
}
export const SETELAN_OTOMATIS_AWAL: SetelanOtomatis = {
  aktif: false,
  keadaan: ["gagal_bayar", "mau_habis", "trial_habis", "belum_scan", "paket_habis"],
  batasHari: 50,
  anggaranHari: 50_000,
  jamMulai: 9,
  jamAkhir: 18,
};
export const BATAS_OTOMATIS = { batasHari: [1, 250], anggaranHari: [1_000, 1_000_000], jam: [6, 21] } as const;
/** Contoh harga template marketing + PPN di dokumentasi SendWia (2026-12-18); harga asli selalu dari pratinjau. */
export const PERKIRAAN_TEMPLAT = 666;
/** Akun dengan keadaan yang sama tidak disapa lagi selama ini. */
export const ULANG_KEADAAN_HARI = 30;

export function uraiOtomatis(mentah: unknown): SetelanOtomatis {
  const d = (mentah && typeof mentah === "object" ? mentah : {}) as Partial<Record<keyof SetelanOtomatis, unknown>>;
  const a = SETELAN_OTOMATIS_AWAL;
  const angka = (v: unknown, [min, maks]: readonly [number, number], bawaan: number): number => (typeof v === "number" && Number.isInteger(v) && v >= min && v <= maks ? v : bawaan);
  const jamMulai = angka(d.jamMulai, BATAS_OTOMATIS.jam, a.jamMulai);
  const jamAkhir = angka(d.jamAkhir, BATAS_OTOMATIS.jam, a.jamAkhir);
  return {
    aktif: d.aktif === true,
    keadaan: Array.isArray(d.keadaan) ? KEADAAN_CRM.filter((k) => (d.keadaan as unknown[]).includes(k)) : a.keadaan,
    batasHari: angka(d.batasHari, BATAS_OTOMATIS.batasHari, a.batasHari),
    anggaranHari: angka(d.anggaranHari, BATAS_OTOMATIS.anggaranHari, a.anggaranHari),
    ...(jamMulai < jamAkhir ? { jamMulai, jamAkhir } : { jamMulai: a.jamMulai, jamAkhir: a.jamAkhir }),
  };
}

/** Sapaan otomatis terakhir satu akun, untuk kolom aksi Daftar akun. */
export interface SapaanAkun {
  chatId: number;
  status: StatusPesanCrm | null;
  pada: number | null;
  dibalas: boolean;
  janganSapa: boolean;
}

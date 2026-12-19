/**
 * WhatsApp resmi untuk CRM internal lewat SendWia (REST API v2): template per keadaan akun & aturan jendela 24 jam.
 * Murni (tanpa I/O): dipakai server, komponen klien, dan uji.
 *
 * Template dikirim otomatis (crm-wa-otomatis.ts); balasannya dijawab AI ChatGerCep.
 */
import {
  type DataPesanCrm,
  type KeadaanCrm,
  KEADAAN_CRM,
  batasTagihan,
  keadaanWa,
  layananTagihan,
  masalahScan,
  masalahTagihan,
  masalahTrial,
  metodeTagihan,
  namaSapaan,
  sebutPaket,
  tanggalSisa,
} from "./crm-def";
import { tanggal, uang } from "./format";
import { MASA_ID } from "./jaminan-def";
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

/** Satu bagian template yang diisi dari data akun. */
export interface VariabelCrm {
  label: string;
  /** Nilai yang mungkin muncul; yang pertama juga contoh resmi saat template diajukan ke Meta. */
  contoh: [string, ...string[]];
}

/** Bentuk template yang diajukan ke Meta, untuk sapaan CRM maupun follow-up. */
export interface TemplatDasar {
  /** Nama di Meta. Isi berubah = naikkan versinya (template lama di Meta tidak ikut berubah). */
  metaNama: string;
  nama: string;
  kategori: (typeof KATEGORI_TEMPLAT)[number];
  /** Variabel {{var1}}.. tidak boleh di awal/akhir isi, tidak boleh bersebelahan (aturan Meta). */
  isi: string;
  variabel: VariabelCrm[];
  /** Tombol yang membuka tautan bayar akun itu (tautan-bayar-def.ts); null = tanpa tombol. */
  tombol: string | null;
}
export interface TemplatCrm extends TemplatDasar {
  nilai: (d: DataPesanCrm, kini: number) => string[];
}

/** Variabel template Meta: satu baris, tanpa tab, tanpa 4+ spasi berurutan, tidak kosong. */
export const rapi = (s: string, cadangan = "-"): string => s.replace(/\s+/g, " ").trim().slice(0, 120) || cadangan;
const sapa = (d: DataPesanCrm): string => rapi(namaSapaan(d.nama), "Kak");
const tgl = (t: number | null): string => (t ? tanggal(t) : "beberapa hari lalu");
const diNomor = (d: DataPesanCrm): string => (d.nomorBot ? `nomor +${d.nomorBot}` : "WhatsApp Anda");

const buat = (k: KeadaanCrm, nama: string, kategori: TemplatCrm["kategori"], isi: string, variabel: VariabelCrm[], nilai: TemplatCrm["nilai"], tombol: string | null = null, slug = `${k}_v2`): TemplatCrm => ({
  metaNama: `cg_crm_${slug}`,
  nama: `CRM ${nama} ${slug.slice(slug.lastIndexOf("_") + 1)}`,
  kategori,
  isi,
  variabel,
  nilai: (d, kini) => nilai(d, kini).map((v) => rapi(v)),
  tombol,
});

const AWAL = `Halo {{var1}}, kami dari tim ${MEREK}.`;
const V_NAMA: VariabelCrm = { label: "Nama", contoh: ["Budi", "Siti", "Kak (nama kosong)"] };
const V_LAYANAN: VariabelCrm = { label: "Layanan", contoh: ["paket Starter", "paket Bisnis", "paket Pro"] };
const V_NOMOR: VariabelCrm = { label: "Nomor WhatsApp", contoh: ["nomor +6281234567890", "WhatsApp Anda"] };
const V_WA: VariabelCrm = {
  label: "Keadaan WhatsApp",
  contoh: ["WhatsApp Anda sudah tersambung ke AI", "WhatsApp Anda sedang terputus sehingga AI belum bisa membalas"],
};

/** Keadaan akun memilih templatenya; layanan, masalah, dan tanggal di dalamnya diisi dari data akun itu saat dikirim. */
export const TEMPLAT_CRM: Record<KeadaanCrm, TemplatCrm> = {
  belum_bayar: buat(
    "belum_bayar", "belum dibayar", "UTILITY",
    `${AWAL}\n\nTagihan {{var2}} lewat {{var3}} masih menunggu pembayaran sampai {{var4}}. Tekan tombol di bawah untuk lanjut bayar. Begitu lunas, paketnya langsung aktif otomatis di akun Anda. Kalau ada kendala, balas pesan ini.`,
    [
      V_NAMA,
      { label: "Layanan & harga", contoh: ["paket Starter Rp99.000", "paket Bisnis Rp249.000"] },
      { label: "Metode bayar", contoh: ["QRIS", "GoPay", "BCA Virtual Account"] },
      { label: "Batas bayar", contoh: ["19 Des 2026 pukul 20.15 WIB"] },
    ],
    (d) => [sapa(d), layananTagihan(d), metodeTagihan(d), batasTagihan(d)],
    "Lanjut bayar",
  ),
  gagal_bayar: buat(
    "gagal_bayar", "pesanan belum selesai", "UTILITY",
    `${AWAL}\n\nPesanan {{var2}} tanggal {{var3}} belum selesai karena {{var4}}. Kalau masih mau, lanjutkan lewat tombol di bawah dan bisa pilih metode lain. Paketnya langsung aktif otomatis di akun Anda. Kalau tidak jadi, abaikan saja pesan ini. Ada kendala? Balas di sini, kami bantu.`,
    [
      V_NAMA,
      { label: "Layanan & harga", contoh: ["paket Starter Rp99.000", "paket Bisnis Rp249.000"] },
      { label: "Tanggal tagihan", contoh: ["18 Des 2026"] },
      { label: "Masalah", contoh: ["sesi pembayaran lewat QRIS sudah berakhir", "transaksi lewat GoPay gagal diproses", "sesi pembayaran lewat BCA Virtual Account sudah berakhir"] },
    ],
    (d) => [sapa(d), layananTagihan(d), tgl(d.tagihanPada), masalahTagihan(d)],
    "Lanjutkan pesanan",
    // Nama ikut dinilai filter SendWia: v2 & v3 bernama "gagal bayar" (istilah kredit macet) ditolak sebagai penagihan utang
    // (2026-12-19), padahal ini pesanan yang belum jadi.
    "pesanan_belum_selesai_v1",
  ),
  mau_habis: buat(
    "mau_habis", "paket mau habis", "UTILITY",
    `${AWAL}\n\nMasa aktif {{var2}} akan berakhir pada {{var3}}. Supaya AI di {{var4}} tetap membalas chat pelanggan, tekan tombol di bawah untuk perpanjang. Balas pesan ini kalau butuh bantuan.`,
    [V_NAMA, V_LAYANAN, { label: "Tanggal & sisa hari", contoh: ["21 Des 2026 (3 hari lagi)", "18 Des 2026 (hari ini)"] }, V_NOMOR],
    (d, kini) => [sapa(d), sebutPaket(d.paket), d.sampai ? tanggalSisa(d.sampai, kini) : "beberapa hari lagi", diNomor(d)],
    "Perpanjang paket",
  ),
  trial_habis: buat(
    "trial_habis", "trial habis", "MARKETING",
    `${AWAL}\n\nFree trial Anda sudah selesai karena {{var2}}, jadi AI di {{var3}} berhenti membalas chat pelanggan. Gimana hasilnya selama trial? Balas pesan ini, kami bantu pilihkan paket yang pas dengan jumlah chat usaha Anda.`,
    [V_NAMA, { label: "Masalah", contoh: ["kuota balasan AI gratisnya sudah terpakai semua", "masa trial berakhir pada 18 Des 2026"] }, V_NOMOR],
    (d) => [sapa(d), masalahTrial(d), diNomor(d)],
  ),
  belum_scan: buat(
    "belum_scan", "belum scan QR", "MARKETING",
    `${AWAL}\n\nTerima kasih sudah daftar sejak {{var2}}. Kami lihat {{var3}}, jadi AI belum bisa membalas chat pelanggan Anda. Ada kendala? Balas pesan ini, kami pandu langkahnya.`,
    [V_NAMA, { label: "Tanggal daftar", contoh: ["18 Des 2026"] }, { label: "Masalah", contoh: ["QR WhatsApp di dasbor belum di-scan", "nomor WhatsApp belum ditambahkan di dasbor"] }],
    (d) => [sapa(d), tgl(d.daftarPada), masalahScan(d)],
  ),
  paket_habis: buat(
    "paket_habis", "paket berakhir", "MARKETING",
    `${AWAL}\n\nMasa aktif {{var2}} sudah berakhir sejak {{var3}}, jadi AI di {{var4}} belum membalas chat pelanggan lagi. Mau aktif lagi? Tekan tombol di bawah, paketnya langsung jalan begitu lunas. Kalau ada yang kurang dari layanan kami, balas pesan ini.`,
    [V_NAMA, V_LAYANAN, { label: "Tanggal berakhir", contoh: ["18 Des 2026"] }, V_NOMOR],
    (d) => [sapa(d), sebutPaket(d.paket), tgl(d.sampai), diNomor(d)],
    "Aktifkan lagi",
  ),
  trial: buat(
    "trial", "trial berjalan", "MARKETING",
    `${AWAL}\n\nFree trial Anda masih berjalan {{var2}}. Kami lihat {{var3}}. Kalau ada yang mau diatur, seperti jawaban AI, Informasi Usaha, atau katalog, balas pesan ini. Kami bantu.`,
    [V_NAMA, { label: "Sisa trial", contoh: ["sampai 21 Des 2026 (2 hari lagi)", "sampai kuota balasannya habis"] }, V_WA],
    (d, kini) => [sapa(d), d.sampai ? `sampai ${tanggalSisa(d.sampai, kini)}` : "sampai kuota balasannya habis", keadaanWa(d)],
  ),
  berlangganan: buat(
    "berlangganan", "berlangganan", "MARKETING",
    `${AWAL}\n\nTerima kasih sudah pakai {{var2}}. Kami lihat {{var3}}. Apakah jawaban AI sudah sesuai harapan? Kalau ada yang perlu dicek atau disesuaikan, balas pesan ini.`,
    [V_NAMA, V_LAYANAN, V_WA],
    (d) => [sapa(d), sebutPaket(d.paket), keadaanWa(d)],
  ),
};

/**
 * Template follow-up (menu Follow-up WA) yang dikirim nomor resmi. prospek_1..3 = orang yang tanya ke nomor CS lalu diam;
 * akun_2 = pengingat akun gratis yang tidak membalas sapaan (sapaannya sendiri memakai TEMPLAT_CRM menurut keadaannya).
 * Topik diringkas AI dari chat orang itu (followup-prospek.ts); paket & harga dari database.
 */
export const KODE_FOLLOWUP = ["prospek_1", "prospek_2", "prospek_3", "akun_2"] as const;
export type KodeFollowup = (typeof KODE_FOLLOWUP)[number];

const V_TOPIK: VariabelCrm = { label: "Topik chat-nya", contoh: ["AI untuk membalas chat toko skincare", "paket untuk 2 nomor WhatsApp", "cara menyambungkan AI ke WhatsApp"] };
const V_TAWARAN: VariabelCrm = { label: "Paket yang pas", contoh: ["paket Starter Rp99.000 untuk 30 hari", "paket Bisnis Rp249.000 untuk 30 hari"] };
const fu = (k: KodeFollowup, nama: string, isi: string, variabel: VariabelCrm[], tombol: string | null = null): TemplatDasar => ({
  metaNama: `cg_fu_${k}_v1`,
  nama: `Follow-up ${nama} v1`,
  kategori: "MARKETING",
  isi: `${AWAL}\n\n${isi}`,
  variabel,
  tombol,
});

export const TEMPLAT_FOLLOWUP: Record<KodeFollowup, TemplatDasar> = {
  prospek_1: fu(
    "prospek_1", "prospek 1",
    "Anda sempat bertanya ke CS kami soal {{var2}}. Pilihannya mulai dari {{var3}}. Balas pesan ini kalau mau dibantu pilih yang pas atau masih ada yang ingin ditanyakan.",
    [V_NAMA, V_TOPIK, { label: "Paket termurah", contoh: ["paket Starter Rp99.000 untuk 30 hari"] }],
  ),
  prospek_2: fu(
    "prospek_2", "prospek 2",
    "Melanjutkan pertanyaan Anda soal {{var2}}. Chat pelanggan yang telat dibalas bisa pindah ke toko lain. AI kami menjawab 24 jam memakai Informasi Usaha Anda sendiri, jadi Anda tinggal meneruskan pesanannya. Mau dibantu siapkan? Balas pesan ini.",
    [V_NAMA, V_TOPIK],
  ),
  prospek_3: fu(
    "prospek_3", "prospek 3",
    `Ini pesan terakhir kami soal {{var2}}, jadi kami tidak akan mengganggu lagi. Kalau nanti siap mencoba, pembayaran pertama lewat GoPay, ShopeePay, atau QRIS dilindungi jaminan uang kembali ${MASA_ID}. Balas pesan ini kapan saja, kami bantu.`,
    [V_NAMA, V_TOPIK],
  ),
  akun_2: fu(
    "akun_2", "pengingat akun gratis",
    "AI di {{var2}} masih berhenti membalas chat pelanggan karena {{var3}}. Dari pemakaian Anda, yang paling pas {{var4}}. Tekan tombol di bawah untuk mengaktifkan, atau balas pesan ini kalau masih ada yang ingin ditanyakan.",
    [V_NAMA, V_NOMOR, { label: "Masalah", contoh: ["kuota balasan AI gratisnya sudah terpakai semua", "masa trial berakhir pada 18 Des 2026"] }, V_TAWARAN],
    "Aktifkan paket",
  ),
};
export const INFO_FOLLOWUP: Record<KodeFollowup, string> = {
  prospek_1: "Prospek, pesan 1",
  prospek_2: "Prospek, pesan 2",
  prospek_3: "Prospek, pesan 3 (pamit)",
  akun_2: "Akun gratis, pengingat",
};
/** "paket Starter Rp99.000 untuk 30 hari". */
export const sebutTawaran = (p: { nama: string; harga: number; durasi_hari: number }): string => `${sebutPaket(p.nama)} ${uang(p.harga)} untuk ${p.durasi_hari} hari`;

export type KodeTemplat = KeadaanCrm | KodeFollowup;
export const KODE_TEMPLAT: readonly KodeTemplat[] = [...KEADAAN_CRM, ...KODE_FOLLOWUP];
export const TEMPLAT_SEMUA: Record<KodeTemplat, TemplatDasar> = { ...TEMPLAT_CRM, ...TEMPLAT_FOLLOWUP };

export const contohTemplat = (t: TemplatDasar): string[] => t.variabel.map((v) => v.contoh[0]);

/** Isi template dipotong menjadi teks tetap dan variabel, untuk menandai bagian yang berubah per akun. */
export const potongTemplat = (t: TemplatDasar): { teks: string; label: string | null }[] =>
  t.isi.split(/(\{\{var\d+\}\})/).filter(Boolean).map((p) => {
    const v = t.variabel[Number(/^\{\{var(\d+)\}\}$/.exec(p)?.[1] ?? 0) - 1];
    return v ? { teks: v.contoh[0], label: v.label } : { teks: p, label: null };
  });

export const FOOTER_TEMPLAT = "Balas STOP untuk berhenti";

/** Isi template dengan variabel terisi: persis yang diterima pelanggan (tanpa footer). */
export const isiTemplat = (t: TemplatDasar, nilai: string[]): string => t.isi.replace(/\{\{var(\d+)\}\}/g, (_, n: string) => nilai[Number(n) - 1] ?? "");

/** Nilai -> komponen body format Meta yang diminta SendWia. */
export const komponenTemplat = (nilai: string[], kodeTombol?: string | null) => [
  { type: "body", parameters: nilai.map((text) => ({ type: "text", text })) },
  ...(kodeTombol ? [{ type: "button", sub_type: "url", index: "0", parameters: [{ type: "text", text: kodeTombol }] }] : []),
];

export const kodeDariMeta = (metaNama: unknown): KodeTemplat | null => KODE_TEMPLAT.find((k) => TEMPLAT_SEMUA[k].metaNama === metaNama) ?? null;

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
  tombol: string | null;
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
  keadaan: ["belum_bayar", "gagal_bayar", "mau_habis", "trial_habis", "belum_scan", "paket_habis"],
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

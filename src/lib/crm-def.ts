/**
 * CRM internal ChatGerCep (panel admin /admin/crm): keadaan tiap akun pengguna dan pesan WhatsApp yang disarankan untuk
 * keadaan itu. Murni (tanpa I/O): dipakai server, komponen klien, dan uji.
 *
 * Tombol Chat hanya membuka WhatsApp milik staf (wa.me) dengan teks terisi; staf yang memutuskan dan menekan kirim.
 * Sistem tidak pernah mengirim apa pun sendiri (aturan anti-blokir: tidak ada pesan WhatsApp keluar otomatis).
 */
import { jamWib, tanggal, uang } from "./format";
import { kanalSah, labelKanal } from "./harga";
import { MEREK } from "./merek";

/** Urutan tab (paling mendesak dulu). Satu akun hanya punya satu keadaan: prioritasnya di CASE crm.ts. */
export const KEADAAN_CRM = ["belum_bayar", "gagal_bayar", "mau_habis", "trial_habis", "belum_scan", "paket_habis", "trial", "berlangganan"] as const;
export type KeadaanCrm = (typeof KEADAAN_CRM)[number];

export const keadaanSah = (v: unknown): v is KeadaanCrm => typeof v === "string" && (KEADAAN_CRM as readonly string[]).includes(v);

export const INFO_KEADAAN: Record<KeadaanCrm, { label: string; keterangan: string; nada: "bahaya" | "waspada" | "info" | "sukses" | "netral" }> = {
  belum_bayar: { label: "Belum dibayar", keterangan: "Tagihan paket sudah dibuat lebih dari 1 jam lalu, belum dibayar, dan masih berlaku.", nada: "bahaya" },
  gagal_bayar: { label: "Gagal bayar", keterangan: "Tagihan paket gagal/kedaluwarsa dalam 14 hari terakhir dan belum ada yang lunas sesudahnya.", nada: "bahaya" },
  mau_habis: { label: "Paket mau habis", keterangan: "Paket aktif berakhir dalam 7 hari.", nada: "waspada" },
  trial_habis: { label: "Trial habis", keterangan: "Kuota atau masa free trial sudah habis, belum pernah berlangganan.", nada: "waspada" },
  belum_scan: { label: "Belum scan QR", keterangan: "Sudah daftar tapi belum pernah menyambungkan WhatsApp.", nada: "info" },
  paket_habis: { label: "Paket berakhir", keterangan: "Pernah berlangganan, sekarang tidak punya paket aktif.", nada: "netral" },
  trial: { label: "Trial berjalan", keterangan: "WhatsApp sudah tersambung, free trial masih berjalan.", nada: "info" },
  berlangganan: { label: "Berlangganan", keterangan: "Paket aktif lebih dari 7 hari lagi.", nada: "sukses" },
};

/** Dari mana nomor WhatsApp akun diambil (urutan prioritas). */
export type SumberTelepon = "chat_cs" | "bayar" | "pribadi" | "bot";
export const LABEL_SUMBER: Record<SumberTelepon, string> = {
  chat_cs: "Pernah chat CS",
  bayar: "Diisi saat bayar",
  pribadi: "Nomor pribadi",
  bot: "Nomor yang di-scan",
};

/**
 * Chat pertama = nomornya belum pernah chat CS kita (sumber nomor pribadi / yang di-scan). Pesan pertama ke nomor
 * seperti ini paling berisiko dilaporkan, jadi dibatasi per staf per hari. Nomor yang pernah chat CS tidak dibatasi.
 */
export const chatPertama = (sumber: SumberTelepon | null): boolean => sumber === "bayar" || sumber === "pribadi" || sumber === "bot";

/** Batas bawaan chat pertama per staf per hari (diubah di halaman CRM, kunci setelan crm_batas_pertama). */
export const BATAS_PERTAMA_AWAL = 20;
export const BATAS_PERTAMA_MAKS = 200;
/** Setelah dihubungi, tombol Chat akun itu dikunci selama ini supaya tidak dikirimi berulang oleh staf lain. */
export const JEDA_HUBUNGI_HARI = 3;

/** Awal hari ini dalam WIB (detik epoch): dasar hitungan batas harian. */
export const awalHariWib = (t: number): number => Math.floor((t + 7 * 3600) / 86400) * 86400 - 7 * 3600;

/** boleh = tombol aktif; jeda = baru dihubungi; batas = kuota chat pertama hari ini habis; tanpa = tidak ada nomor. */
export type StatusTombol = "boleh" | "jeda" | "batas" | "tanpa";

export function statusTombol(b: { telepon: string | null; sumber: SumberTelepon | null; hubungiPada: number | null }, kini: number, sisaPertama: number): StatusTombol {
  if (!b.telepon) return "tanpa";
  if (b.hubungiPada !== null && kini - b.hubungiPada < JEDA_HUBUNGI_HARI * 86400) return "jeda";
  if (chatPertama(b.sumber) && sisaPertama <= 0) return "batas";
  return "boleh";
}

export interface DataPesanCrm {
  keadaan: KeadaanCrm;
  nama: string;
  /** Paket yang relevan: aktif / terakhir / yang gagal dibayar. */
  paket: string | null;
  /** Detik epoch: paket aktif / terakhir berakhir, atau trial berakhir. */
  sampai: number | null;
  /** Detik epoch tagihan yang gagal (gagal_bayar). */
  tagihanPada: number | null;
  daftarPada: number;
  /** Nomor yang di-scan (digit) untuk menyebut nomor mana yang AI-nya berhenti. */
  nomorBot: string | null;
  /** Tagihan yang gagal: nominal, kanal bayar, provider, dan statusnya (dasar kalimat masalahnya). */
  tagihan?: { orderId: string; jumlah: number; kanal: string | null; gateway: string | null; status: string; kedaluwarsa: number | null } | null;
  /** Trial berhenti karena kuota balasannya habis (bukan karena masanya lewat). */
  kuotaHabis?: boolean;
  /** Trial berakhir (detik epoch), bila masanya dibatasi. */
  trialSampai?: number | null;
  /** Sudah menambahkan nomor di dasbor (belum tentu di-scan). */
  punyaNomor?: boolean;
  /** Semua nomor akun ini jelas terputus (bukan sedang menyambung). */
  terputus?: boolean;
}

/** "Budi Santoso" -> "Budi"; kosong -> "Kak". */
export function namaSapaan(nama: string): string {
  const depan = nama.trim().split(/\s+/)[0] ?? "";
  return depan && depan.length <= 24 && !depan.includes("@") ? depan : "Kak";
}

const sisaHari = (sampai: number, kini: number): number => Math.max(0, Math.ceil((sampai - kini) / 86400));
/** "21 Des 2026 (3 hari lagi)". */
export const tanggalSisa = (sampai: number, kini: number): string => {
  const sisa = sisaHari(sampai, kini);
  return `${tanggal(sampai)} (${sisa === 0 ? "hari ini" : `${sisa} hari lagi`})`;
};

// Kalimat yang berubah menurut keadaan nyata akun, dipakai pesan wa.me dan template WhatsApp resmi.

/** "paket Starter Rp99.000": layanan yang gagal dibayar beserta nominalnya. */
export const layananTagihan = (d: DataPesanCrm): string => `${sebutPaket(d.paket)}${d.tagihan?.jumlah ? ` ${uang(d.tagihan.jumlah)}` : ""}`;

/** Kenapa pembayarannya belum berhasil, menyebut metode bayarnya. */
export function masalahTagihan(d: DataPesanCrm): string {
  const k = d.tagihan?.kanal;
  const lewat = kanalSah(k) ? ` lewat ${labelKanal(k, "id", d.tagihan?.gateway)}` : "";
  if (d.tagihan?.status === "kedaluwarsa") return `sesi pembayaran${lewat} sudah berakhir`;
  return d.tagihan?.status === "gagal" ? `transaksi${lewat} gagal diproses` : "transaksinya belum selesai";
}

export function metodeTagihan(d: DataPesanCrm): string {
  const k = d.tagihan?.kanal;
  return kanalSah(k) ? labelKanal(k, "id", d.tagihan?.gateway) : "metode yang dipilih";
}

/** "19 Des 2026 pukul 20.15 WIB". */
export const batasTagihan = (d: DataPesanCrm): string => (d.tagihan?.kedaluwarsa ? `${tanggal(d.tagihan.kedaluwarsa)} pukul ${jamWib(d.tagihan.kedaluwarsa)} WIB` : "hari ini");

/** Kenapa AI berhenti setelah trial. */
export const masalahTrial = (d: DataPesanCrm): string =>
  d.kuotaHabis ? "kuota balasan AI gratisnya sudah terpakai semua" : d.trialSampai ? `masa trial berakhir pada ${tanggal(d.trialSampai)}` : "masa trial sudah berakhir";

/** Sampai mana pendaftar ini berhenti sebelum WhatsApp-nya tersambung. */
export const masalahScan = (d: DataPesanCrm): string => (d.punyaNomor ? "QR WhatsApp di dasbor belum di-scan" : "nomor WhatsApp belum ditambahkan di dasbor");

export const keadaanWa = (d: DataPesanCrm): string => (d.terputus ? "WhatsApp Anda sedang terputus sehingga AI belum bisa membalas" : "WhatsApp Anda sudah tersambung ke AI");

/** "Paket Voucher" / "Starter" -> "paket Voucher" / "paket Starter" (tanpa "paket Paket ..."). */
export function sebutPaket(nama: string | null, awalBesar = false): string {
  const isi = nama?.trim().replace(/^paket\s+/i, "") ?? "";
  const kata = awalBesar ? "Paket" : "paket";
  return isi ? `${kata} ${isi}` : `${kata}nya`;
}

/**
 * Pesan pembuka yang disarankan per keadaan, atas nama tim (bukan nama staf pribadi): "kami dari tim ChatGerCep".
 * Bahasa sopan-santai, satu ajakan jelas, tanpa tautan (staf bisa menambahkannya sendiri di WhatsApp sebelum mengirim).
 */
export function pesanCrm(d: DataPesanCrm, kini: number): string {
  const sapa = `Halo ${namaSapaan(d.nama)}, kami dari tim ${MEREK}.`;
  const paket = sebutPaket(d.paket);
  const nomor = d.nomorBot ? ` di nomor +${d.nomorBot}` : "";
  switch (d.keadaan) {
    case "belum_bayar":
      return `${sapa}\n\nTagihan ${layananTagihan(d)} lewat ${metodeTagihan(d)} masih menunggu pembayaran sampai ${batasTagihan(d)}. Begitu dibayar, paketnya langsung aktif otomatis. Ada kendala? Balas saja di sini, kami bantu.`;
    case "gagal_bayar":
      return `${sapa}\n\nKami lihat pembayaran ${layananTagihan(d)}${d.tagihanPada ? ` tanggal ${tanggal(d.tagihanPada)}` : ""} belum berhasil karena ${masalahTagihan(d)}. Ada kendala di metode bayarnya? Kalau mau, kami bantu cek atau kirimkan cara bayar lain supaya paketnya bisa langsung aktif.`;
    case "mau_habis": {
      const kapan = d.sampai ? ` pada ${tanggalSisa(d.sampai, kini)}` : " sebentar lagi";
      return `${sapa}\n\nMau mengingatkan, ${paket} akan berakhir${kapan}. Supaya AI tetap membalas chat pelanggan tanpa jeda, perpanjangannya bisa dari menu Langganan di dasbor. Kalau ada pertanyaan soal paket, balas di sini saja ya.`;
    }
    case "trial_habis":
      return `${sapa}\n\nFree trial ${MEREK}-nya sudah selesai karena ${masalahTrial(d)}, jadi AI${nomor} sekarang berhenti membalas chat pelanggan. Gimana hasilnya selama trial? Kalau cocok, kami bantu pilihkan paket yang pas dengan jumlah chat usahanya.`;
    case "belum_scan":
      return `${sapa}\n\nTerima kasih sudah daftar sejak ${tanggal(d.daftarPada)}. Kami lihat WhatsApp-nya belum disambungkan ke ${MEREK}: ${masalahScan(d)}. Ada kendala? Kalau mau, kami pandu langkahnya di sini, cukup 2 menit.`;
    case "paket_habis":
      return `${sapa}\n\n${sebutPaket(d.paket, true)} sudah berakhir${d.sampai ? ` sejak ${tanggal(d.sampai)}` : ""}, jadi AI belum membalas chat pelanggan lagi. Boleh tahu ada yang kurang dari ${MEREK}? Kalau mau aktif lagi, kami bantu prosesnya.`;
    case "trial":
      return `${sapa}\n\nGimana pengalaman pakai AI ${MEREK} sejauh ini?${d.sampai ? ` Free trial-nya masih berjalan sampai ${tanggal(d.sampai)}.` : ""} Kalau ada yang mau diatur (jawaban AI, Informasi Usaha, katalog), kabari saja, kami bantu.`;
    case "berlangganan":
      return `${sapa}\n\nTerima kasih sudah pakai ${paket}. Mau cek saja, AI-nya sudah membalas pelanggan sesuai harapan? Kalau ada yang perlu disesuaikan, kabari ya.`;
  }
}

/** Nomor WhatsApp internasional digit saja (08… -> 628…); null bila bukan nomor yang masuk akal. */
export function teleponSah(mentah: string | null | undefined): string | null {
  let d = (mentah ?? "").replace(/\D/g, "");
  if (d.startsWith("0")) d = `62${d.slice(1)}`;
  return /^[1-9]\d{7,14}$/.test(d) ? d : null;
}

export const urlChatWa = (telepon: string, pesan: string): string => `https://wa.me/${telepon}?text=${encodeURIComponent(pesan)}`;

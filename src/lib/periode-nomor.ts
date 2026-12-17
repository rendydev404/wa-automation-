/**
 * Pilihan periode statistik di halaman detail nomor (/nomor/[id]): hari ini, kemarin, 7 hari, 30 hari, bulan ini, dan
 * rentang tanggal sendiri. Murni (tanpa I/O): dipakai server (stat-periode.ts) dan klien (pemilih periode).
 * Tanggal = kalender WIB, format YYYY-MM-DD; statistik harian tersimpan per tanggal WIB di tabel stats.
 */
import type { Bahasa } from "./bahasa";

export const PERIODE_TETAP = ["hari", "kemarin", "7", "30", "bulan"] as const;
export type PeriodeTetap = (typeof PERIODE_TETAP)[number];
export type PeriodeNomor = PeriodeTetap | "custom";

export const LABEL_PERIODE: Record<PeriodeNomor, Record<Bahasa, string>> = {
  hari: { id: "Hari ini", en: "Today" },
  kemarin: { id: "Kemarin", en: "Yesterday" },
  "7": { id: "7 hari", en: "7 days" },
  "30": { id: "30 hari", en: "30 days" },
  bulan: { id: "Bulan ini", en: "This month" },
  custom: { id: "Custom", en: "Custom" },
};

export const bacaPeriodeNomor = (x: unknown): PeriodeNomor => (x === "custom" || (PERIODE_TETAP as readonly unknown[]).includes(x) ? (x as PeriodeNomor) : "hari");

/** Rentang custom paling panjang (hari). */
export const MAKS_HARI_CUSTOM = 366;
/** Histori pesan disimpan sekian hari (format.ts UMUR_HISTORI_HARI): "pelanggan chat" hanya bisa dihitung di dalamnya. */
export const HARI_RIWAYAT_CHAT = 30;

const HARI_MS = 86_400_000;
export const geserHari = (t: string, n: number): string => new Date(Date.parse(`${t}T00:00:00Z`) + n * HARI_MS).toISOString().slice(0, 10);
/** Nomor hari sejak epoch untuk tanggal WIB (sama dengan floor((detik + 7 jam) / 86400)). */
export const nomorHari = (t: string): number => Date.parse(`${t}T00:00:00Z`) / HARI_MS;
/** Detik epoch pukul 00.00 WIB tanggal itu. */
export const awalWib = (t: string): number => Date.parse(`${t}T00:00:00+07:00`) / 1000;

export function daftarHari(dari: string, sampai: string): string[] {
  const n = nomorHari(sampai) - nomorHari(dari) + 1;
  return Array.from({ length: Math.max(0, n) }, (_, i) => geserHari(dari, i));
}

export const tanggalSah = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

export interface Rentang {
  dari: string;
  sampai: string;
}

export function rentangTetap(p: PeriodeTetap, hariIni: string): Rentang {
  switch (p) {
    case "hari":
      return { dari: hariIni, sampai: hariIni };
    case "kemarin":
      return { dari: geserHari(hariIni, -1), sampai: geserHari(hariIni, -1) };
    case "7":
      return { dari: geserHari(hariIni, -6), sampai: hariIni };
    case "30":
      return { dari: geserHari(hariIni, -29), sampai: hariIni };
    case "bulan":
      return { dari: `${hariIni.slice(0, 8)}01`, sampai: hariIni };
  }
}

/** Rentang sama panjang tepat sebelum `r` (pembanding). */
export function rentangLalu(r: Rentang): Rentang {
  const n = nomorHari(r.sampai) - nomorHari(r.dari) + 1;
  return { dari: geserHari(r.dari, -n), sampai: geserHari(r.dari, -1) };
}

/** Periksa rentang custom; null = sah, selain itu pesan galat. */
export function periksaCustom(dari: unknown, sampai: unknown, hariIni: string, b: Bahasa = "id"): string | null {
  const t = (id: string, en: string) => (b === "en" ? en : id);
  if (!tanggalSah(dari) || !tanggalSah(sampai)) return t("Pilih tanggal mulai dan akhir.", "Pick a start and end date.");
  if (dari > sampai) return t("Tanggal mulai harus sebelum tanggal akhir.", "The start date must be before the end date.");
  if (sampai > hariIni) return t("Tanggal akhir tidak boleh lewat hari ini.", "The end date can't be after today.");
  if (nomorHari(sampai) - nomorHari(dari) + 1 > MAKS_HARI_CUSTOM) return t(`Rentang paling panjang ${MAKS_HARI_CUSTOM} hari.`, `The longest range is ${MAKS_HARI_CUSTOM} days.`);
  return null;
}

export interface AngkaPeriode extends Rentang {
  masuk: number;
  dibalas: number;
  /** Angka rentang sebelumnya yang sama panjang (pembanding). */
  masukLalu: number;
  dibalasLalu: number;
  /** Pelanggan berbeda yang mengirim pesan dalam rentang; null = di luar jangkauan histori chat. */
  pelanggan: number | null;
  /**
   * Chat pelanggan dalam rentang menurut siapa yang menjawabnya (jumlahnya = pelanggan): ai, admin (hanya dibalas
   * manusia), belum (tidak dijawab di rentang itu; `disaring` = bagian dari belum yang spam / dibisukan penyaring).
   * null = di luar jangkauan histori chat.
   */
  chat: { ai: number; admin: number; belum: number; disaring: number } | null;
  /**
   * Chat prospek yang terakhir dinilai AI dalam rentang, menurut tingkat minat saat dinilai: hot (siap beli), warm
   * (menimbang serius), cold (minat tipis). Penilaian terbaru saja yang tersimpan per chat, jadi rentang lampau adalah
   * perkiraan (chat yang dinilai ulang belakangan pindah ke rentang terbarunya).
   */
  prospek: { hot: number; warm: number; cold: number };
  /** Deret harian untuk grafik kecil (satu hari: 7 hari yang berakhir di hari itu). */
  deret: { tanggal: string; masuk: number; dibalas: number }[];
}

/** "17 Des 2026" / "11–17 Des 2026" / "28 Nov – 4 Des 2026". */
export function teksRentang(r: Rentang, b: Bahasa = "id"): string {
  const lokal = b === "en" ? "en-GB" : "id-ID";
  const f = (t: string, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(lokal, { timeZone: "UTC", ...o }).format(new Date(`${t}T00:00:00Z`));
  const penuh = { day: "numeric", month: "short", year: "numeric" } as const;
  if (r.dari === r.sampai) return f(r.dari, penuh);
  if (r.dari.slice(0, 7) === r.sampai.slice(0, 7)) return `${f(r.dari, { day: "numeric" })}–${f(r.sampai, penuh)}`;
  if (r.dari.slice(0, 4) === r.sampai.slice(0, 4)) return `${f(r.dari, { day: "numeric", month: "short" })} – ${f(r.sampai, penuh)}`;
  return `${f(r.dari, penuh)} – ${f(r.sampai, penuh)}`;
}

/** Teks pembanding untuk Delta: "kemarin", "hari sebelumnya", "7 hari sebelumnya". */
export function teksPembanding(p: PeriodeNomor, r: Rentang, b: Bahasa = "id"): string {
  if (p === "hari") return b === "en" ? "yesterday" : "kemarin";
  const n = nomorHari(r.sampai) - nomorHari(r.dari) + 1;
  if (n === 1) return b === "en" ? "the day before" : "hari sebelumnya";
  return b === "en" ? `previous ${n} days` : `${n} hari sebelumnya`;
}

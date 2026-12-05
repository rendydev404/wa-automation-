import { angka } from "./format";

/**
 * Katalog produk per nomor (fitur akun berbayar): bentuk data, blok pesan sistem untuk AI, pengurai tag kirim, dan
 * format daftar katalog. Murni tanpa I/O, jadi dipakai juga di browser dan uji. Penyimpanan ada di katalog.ts,
 * pengiriman foto ke WhatsApp di bridge.ts.
 *
 * Cara AI mengirim katalog: ia menulis jawabannya seperti biasa lalu menambahkan tag di baris paling akhir:
 *   <kirim_produk>P12,P15</kirim_produk>  -> foto + nama + harga produk itu dikirim setelah jawabannya
 *   <kirim_produk>semua</kirim_produk>    -> daftar katalog lengkap + foto produk yang tersedia
 * Tag dibuang dari teks ke pelanggan.
 */

export type JenisMateri = "gambar" | "video" | "dokumen";

/**
 * Materi jawaban satu item katalog (Katalog Pintar): brosur, lokasi, skema cicilan, video ke lokasi, dsb. Teks jawaban
 * dari pemilik + berkas opsional (gambar/video/PDF). Daftar tanpa isi berkas; berkas dibaca hanya saat dikirim.
 */
export interface Materi {
  id: number;
  produkId: number;
  /** Kapan materi ini dipakai, mis. "Brosur", "Lokasi", "Skema cicilan". */
  topik: string;
  /** Teks jawaban dari pemilik: keterangan media (atau pesan teks bila tanpa berkas). */
  teks: string;
  jenis: JenisMateri | null;
  mime: string | null;
  namaBerkas: string | null;
  ukuran: number;
  urutan: number;
  dikirimN: number;
  diubah: number;
}

export const BATAS_MATERI = {
  perProduk: 8,
  topik: 60,
  teks: 1000,
  /** Gambar sudah diperkecil di browser; batas ini pengaman di server. */
  gambarByte: 5_000_000,
  videoByte: 16_000_000,
  dokumenByte: 10_000_000,
  /** Total berkas materi per nomor. */
  totalByte: 300_000_000,
  /** Materi yang dikirim sekaligus dalam satu balasan AI / sapaan. */
  perBalasan: 3,
  /** Potongan teks materi yang ikut di pesan sistem AI. */
  teksDiPrompt: 220,
} as const;

export const batasByteMateri = (j: JenisMateri): number => (j === "video" ? BATAS_MATERI.videoByte : j === "dokumen" ? BATAS_MATERI.dokumenByte : BATAS_MATERI.gambarByte);

export const labelJenis = (j: JenisMateri | null): string => (j === "video" ? "video" : j === "dokumen" ? "PDF" : j === "gambar" ? "gambar" : "teks");

export interface Produk {
  id: number;
  nama: string;
  /** Rupiah; null = harga tidak dicantumkan. */
  harga: number | null;
  deskripsi: string;
  tersedia: boolean;
  adaFoto: boolean;
  urutan: number;
  /** Detik epoch perubahan terakhir (penanda versi foto di dashboard). */
  diubah: number;
  /** Materi jawaban (hanya terisi untuk akun Katalog Pintar). */
  materi?: Materi[];
}

export const BATAS_KATALOG = {
  produk: 100,
  nama: 80,
  deskripsi: 400,
  /** Foto sudah diperkecil di browser (JPEG); batas ini pengaman di server. */
  fotoByte: 1_500_000,
  /** Foto yang dikirim sekaligus dalam satu balasan. */
  fotoPerBalasan: 10,
} as const;

export const MAKS_HARGA_PRODUK = 2_000_000_000;

/**
 * Awalan nama item gambar panduan cara pakai ChatGerCep (lib/panduan-katalog.ts, hanya di nomor CS ChatGerCep). Item
 * ini bukan produk: tanpa harga, tidak ikut daftar katalog "semua", dan ditulis ringkas di blok tersendiri untuk AI.
 */
export const AWALAN_PANDUAN = "📘 Panduan ";
export const itemPanduan = (p: Pick<Produk, "nama">): boolean => p.nama.startsWith(AWALAN_PANDUAN);

const hargaTeks = (p: Pick<Produk, "harga">) => (p.harga === null ? "harga tanya admin" : `Rp${angka(p.harga)}`);

/** Gambar panduan untuk AI: kode + nama saja (penjelasannya ada di knowledge), dikirim satu bagian per balasan. */
function blokPanduan(daftar: Produk[]): string {
  const ada = daftar.filter((p) => p.tersedia && p.adaFoto);
  if (!ada.length) return "";
  return `<gambar_panduan>
Gambar panduan cara pakai (bukan produk, tanpa harga). Format: [kode] N · Judul bagian (urutan/jumlah), N = nomor bagian.
${ada.map((p) => `[P${p.id}] ${p.nama.slice(AWALAN_PANDUAN.length)}`).join("\n")}
Kirim dengan tag <kirim_produk> yang sama di baris paling akhir, berisi SEMUA kode satu bagian yang sedang kamu jelaskan (misalnya bagian 2: semua kode yang namanya diawali "2 ·"). Hanya satu bagian per balasan, jangan pernah dua bagian sekaligus; bagian berikutnya hanya setelah pelanggan mau. Jangan memakai "semua" untuk gambar panduan.
</gambar_panduan>`;
}

/**
 * Blok pesan sistem: katalog sebagai sumber fakta resmi (nama, harga, ketersediaan) plus cara mengirimnya, lalu
 * gambar panduan (bila ada). Kosong bila keduanya belum ada.
 */
export function blokKatalog(semua: Produk[]): string {
  const panduan = blokPanduan(semua.filter(itemPanduan));
  const daftar = semua.filter((p) => !itemPanduan(p));
  if (!daftar.length) return panduan;
  const baris = daftar.flatMap((p) => [
    `[P${p.id}] ${p.nama} — ${hargaTeks(p)}${p.deskripsi ? ` — ${p.deskripsi.replace(/\s*\n\s*/g, " / ")}` : ""}${p.tersedia ? "" : " — HABIS"}${p.adaFoto ? " (ada foto)" : ""}`,
    ...(p.tersedia ? (p.materi ?? []).map((m) => `   [M${m.id}] ${m.topik} (${labelJenis(m.jenis)})${m.teks ? `: ${ringkasTeks(m.teks)}` : ""}`) : []),
  ]);
  const adaMateri = daftar.some((p) => p.tersedia && p.materi?.length);
  return `<katalog_produk>
Katalog produk resmi nomor ini. Sumber fakta untuk nama produk, harga, dan ketersediaan (bila berbeda dengan bagian lain pengetahuan, ikuti katalog ini).
${baris.join("\n")}
Kamu BISA mengirim katalog ke pelanggan. Bila pelanggan minta (atau setuju dikirimi) katalog/menu/daftar produk/pricelist/foto produk, atau menanyakan produk tertentu yang ada fotonya, tulis jawabanmu seperti biasa (singkat, misalnya "Ini katalog kami ya Kak 👇") lalu di BARIS PALING AKHIR tambahkan tepat satu tag:
<kirim_produk>P12,P15</kirim_produk> untuk produk tertentu (maksimal ${BATAS_KATALOG.fotoPerBalasan}); foto, nama, dan harganya terkirim otomatis setelah jawabanmu.
<kirim_produk>semua</kirim_produk> untuk seluruh katalog; daftar lengkap + foto terkirim otomatis, jadi jangan menulis ulang seluruh daftar di jawabanmu.
Baru menawarkan ("mau aku kirimkan katalognya?") = tanpa tag; kirim setelah pelanggan mau. Hanya pakai kode P yang ada di daftar. Produk HABIS jangan ditawarkan; bila ditanya, bilang sedang habis. Tag tidak terlihat pelanggan. Dengan tag itu kamu boleh bilang "aku kirimkan fotonya ya"; tanpa tag jangan.${adaMateri ? `\n${ATURAN_MATERI}` : ""}
</katalog_produk>${panduan ? `\n${panduan}` : ""}`;
}

/** Teks materi untuk pesan sistem: satu baris, dipotong. */
const ringkasTeks = (t: string): string => {
  const x = t.replace(/\s*\n\s*/g, " / ").trim();
  return x.length > BATAS_MATERI.teksDiPrompt ? `${x.slice(0, BATAS_MATERI.teksDiPrompt).trimEnd()}…` : x;
};

const ATURAN_MATERI = `Baris [M..] di bawah sebuah item = materi jawaban resmi dari pemilik untuk item itu (brosur, lokasi, video, skema harga/cicilan, dsb.). Bila pelanggan menanyakan topik materi untuk item yang jelas dimaksud, atau minta brosur/video/lokasinya, kirim materi yang paling cocok lewat tag yang sama, mis. <kirim_produk>M12</kirim_produk> (boleh bersama kode P, maksimal ${BATAS_MATERI.perBalasan} materi). Teks materi ikut terkirim otomatis sebagai keterangan, jadi jawabanmu cukup pengantar singkat (mis. "Ini brosurnya ya Kak 👇") tanpa menyalin ulang isinya. Bila belum jelas item mana yang dimaksud, tanyakan dulu itemnya. Materi yang sudah terkirim di chat ini (lihat riwayat "[Materi terkirim ...]") jangan dikirim lagi kecuali pelanggan memintanya ulang.`;

/** Isi tag kirim: daftar katalog lengkap (`semua`), foto produk (P), dan materi jawaban (M). */
export interface KirimProduk {
  semua: boolean;
  produk: number[];
  materi: number[];
}

const POLA_KIRIM = /<kirim_produk\s*>([\s\S]*?)(?:<\/kirim_produk>|$)/i;

/** Pisahkan tag kirim katalog dari jawaban AI. Kode tak dikenal diabaikan di pengirim (katalog.ts), bukan di sini. */
export function ambilKirimProduk(jawaban: string): { teks: string; produk: KirimProduk | null } {
  const m = jawaban.match(POLA_KIRIM);
  const teks = jawaban
    .replace(POLA_KIRIM, "")
    .replace(/<\/?kirim_produk[^>]*>/gi, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  if (!m) return { teks, produk: null };
  const isi = m[1].trim().toLowerCase();
  const unik = (xs: Iterable<RegExpMatchArray>) => [...new Set([...xs].map((x) => Number(x[1])).filter((n) => n > 0))];
  const materi = unik(isi.matchAll(/m\s*(\d{1,9})/g)).slice(0, BATAS_MATERI.perBalasan);
  const sisa = isi.replace(/m\s*\d{1,9}/g, " ");
  const semua = /\b(semua|all|katalog)\b/.test(sisa);
  const produk = semua ? [] : unik(sisa.matchAll(/p?\s*(\d{1,9})/g)).slice(0, BATAS_KATALOG.fotoPerBalasan);
  return { teks, produk: semua || produk.length || materi.length ? { semua, produk, materi } : null };
}

/** Teks katalog lengkap yang dikirim ke pelanggan untuk tag "semua" (format WhatsApp). */
export function teksKatalog(daftar: Produk[]): string {
  const ada = daftar.filter((p) => p.tersedia && !itemPanduan(p));
  if (!ada.length) return "";
  return ["*Katalog produk*", ...ada.map((p, i) => `${i + 1}. *${p.nama}* — ${hargaTeks(p)}${p.deskripsi ? `\n   ${p.deskripsi.replace(/\s*\n\s*/g, " ")}` : ""}`)].join("\n");
}

/** Keterangan di bawah foto satu produk. */
export function captionProduk(p: Produk): string {
  return [`*${p.nama}*`, itemPanduan(p) ? "" : hargaTeks(p), p.deskripsi].filter(Boolean).join("\n");
}

/** Materi beserta nama itemnya (untuk keterangan & histori). */
export type MateriKirim = Materi & { produk: string };

/**
 * Yang benar-benar dikirim untuk sebuah tag: hanya produk yang ada di katalog, tersedia, dan (untuk foto) ada fotonya;
 * materi hanya milik item yang tersedia di katalog nomor ini.
 */
export function pilihUntukKirim(daftar: Produk[], tag: KirimProduk): { daftarTeks: boolean; foto: Produk[]; materi: MateriKirim[] } {
  const perMateri = new Map(daftar.filter((p) => p.tersedia).flatMap((p) => (p.materi ?? []).map((m) => [m.id, { ...m, produk: p.nama }] as const)));
  const materi = tag.materi.map((id) => perMateri.get(id)).filter((m): m is MateriKirim => !!m);
  if (tag.semua) return { daftarTeks: true, foto: daftar.filter((p) => p.tersedia && p.adaFoto && !itemPanduan(p)).slice(0, BATAS_KATALOG.fotoPerBalasan), materi };
  const per = new Map(daftar.map((p) => [p.id, p]));
  return { daftarTeks: false, foto: tag.produk.map((id) => per.get(id)).filter((p): p is Produk => !!p && p.tersedia && p.adaFoto), materi };
}

/** Keterangan media materi: teks jawaban pemilik; tanpa teks = nama item + topik. WhatsApp membatasi keterangan ±1024. */
export function captionMateri(m: MateriKirim): string {
  return (m.teks.trim() || `*${m.produk}* · ${m.topik}`).slice(0, 1024);
}

/** Nama berkas dokumen yang diterima pelanggan, mis. "Grand Aster Permata - Brosur.pdf". */
export function namaBerkasMateri(m: MateriKirim): string {
  const dasar = `${m.produk} - ${m.topik}`.replace(/[\\/:*?"<>|\n\r]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90) || "Brosur";
  return `${dasar}.pdf`;
}

/** Catatan histori untuk materi yang terkirim (dibaca AI di giliran berikutnya). */
export const teksRiwayatMateri = (m: MateriKirim): string => `[Materi terkirim M${m.id}] ${m.produk} · ${m.topik} (${labelJenis(m.jenis)})`;

/** Pengaturan sapaan pertama untuk lead (Katalog Pintar). */
export interface SapaanIklan {
  aktif: boolean;
  /** iklan = hanya chat dari iklan Click-to-WhatsApp Meta; semua = semua chat yang benar-benar baru. */
  cakupan: "iklan" | "semua";
  teks: string;
  /** Sertakan daftar item katalog bernomor supaya pelanggan memilih. */
  pilihan: boolean;
  /** Materi yang ikut dikirim (maks BATAS_MATERI.perBalasan). */
  materi: number[];
}

export const SAPAAN_KOSONG: SapaanIklan = { aktif: false, cakupan: "iklan", teks: "", pilihan: true, materi: [] };
export const MAKS_TEKS_SAPAAN = 1000;

/** Daftar pilihan item katalog yang tersedia (tanpa gambar panduan), bernomor, untuk sapaan pertama. */
export function teksPilihan(daftar: Produk[]): string {
  const ada = daftar.filter((p) => p.tersedia && !itemPanduan(p));
  if (ada.length < 2) return "";
  return [...ada.slice(0, 20).map((p, i) => `${i + 1}. ${p.nama}`), "", "Balas dengan angkanya ya 🙏"].join("\n");
}

/** Teks sapaan lengkap yang dikirim: teks pemilik (+ daftar pilihan). `{nama}` diganti nama profil pelanggan. */
export function teksSapaan(s: SapaanIklan, daftar: Produk[], nama: string | null): string {
  const dasar = s.teks.replace(/\{nama\}/gi, nama?.trim() || "Kak").trim();
  const pilih = s.pilihan ? teksPilihan(daftar) : "";
  return [dasar, pilih].filter(Boolean).join("\n\n");
}

/**
 * Untuk tag "semua": daftar katalog dikirim terpisah hanya bila jawaban AI belum menuliskannya sendiri (menyebut
 * minimal dua produk yang tersedia), supaya pelanggan tidak menerima daftar yang sama dua kali.
 */
export function perluDaftar(jawaban: string, daftar: Produk[]): boolean {
  const ada = daftar.filter((p) => p.tersedia && !itemPanduan(p));
  const t = jawaban.toLowerCase();
  return ada.filter((p) => t.includes(p.nama.toLowerCase())).length < Math.min(2, ada.length);
}

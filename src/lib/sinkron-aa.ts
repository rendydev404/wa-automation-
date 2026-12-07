import "server-only";
import { createHash } from "node:crypto";
import { db, getSetting, sekarang, setSetting } from "./db";
import { DOKUMEN_AKBARALATAS, rapikanTeks } from "./knowledge";
import { perbaruiDokumenOtomatis } from "./sinkron";
import { skala } from "./skala-waktu";

/**
 * Sinkron otomatis produk, harga, link landing page, promo, kebijakan & FAQ toko akbaralatas.com ke base knowledge
 * nomor CS yang dinyalakan admin (sama seperti data kasir Suka Shawarma di sinkron.ts).
 *
 * Alur: admin akbaralatas mengubah data -> server akbaralatas mengirim sinyal bertanda tangan ke /api/sinkron-aa (badan
 * tanpa data) -> di sini ditunda JEDA_MS (sinyal beruntun = satu tarikan) -> GET /pengetahuan.json (data publik toko,
 * ETag) -> teks disusun jadi kartu pencarian -> dokumen otomatis tiap nomor diganti dalam satu transaksi, hanya bila
 * isinya berubah. Pengaman: satu tarikan tiap JAGA_MS (menutup sinyal yang hilang, mis. promo yang tutup sendiri) yang
 * dijawab 304 tanpa badan bila datanya sama. Tanpa nomor yang ikut, tidak ada permintaan apa pun.
 */

const PENANDA = DOKUMEN_AKBARALATAS;
const JUDUL = "Produk, harga, link landing page & info toko akbaralatas.com (otomatis)";
const KUNCI_NOMOR = "sinkron_aa_nomor";
const KUNCI_STATUS = "sinkron_aa_status";
const KUNCI_HASH = "sinkron_aa_hash:";
const KUNCI_ETAG = "sinkron_aa_etag"; // ETag + hash dokumen tarikan terakhir (JSON)
const URL_BAWAAN = "https://akbaralatas.com/pengetahuan.json";
const JEDA_MS = 3_000;
const JAGA_MS = 3600_000;
const MAKS_KARTU = 1_100;
const MAKS_BARIS = 700;

export interface KonfigurasiAa {
  url: string;
  /** Rahasia HMAC sinyal dari akbaralatas; null = sinyal ditolak (tarikan berkala tetap jalan). */
  rahasia: string | null;
}

export function konfigurasiAa(): KonfigurasiAa {
  const url = process.env.SINKRON_AA_URL?.trim() || URL_BAWAAN;
  const rahasia = process.env.SINKRON_AA_RAHASIA?.trim() || null;
  return { url, rahasia: rahasia && rahasia.length >= 16 ? rahasia : null };
}

export interface StatusAa {
  waktu: number | null; // detik epoch tarikan terakhir yang berhasil
  karakter: number;
  produk: number;
  galat: string | null;
}

interface Keadaan {
  jeda: ReturnType<typeof setTimeout> | null;
  jaga: ReturnType<typeof setInterval> | null;
  jalan: Promise<void> | null;
  ulang: boolean;
  /** Tarikan pertama sejak proses menyala selalu meminta badan lengkap (tanpa ETag): format kartu di versi baru ikut terpakai walau data toko tidak berubah. */
  penuh: boolean;
}
const g = globalThis as unknown as { __waSinkronAa?: Keadaan };
const st = (g.__waSinkronAa ??= { jeda: null, jaga: null, jalan: null, ulang: false, penuh: true });

// ---------- Nomor yang ikut ----------

export async function nomorSinkronAa(): Promise<number[]> {
  try {
    const v = JSON.parse((await getSetting(KUNCI_NOMOR)) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is number => Number.isInteger(x)) : [];
  } catch {
    return [];
  }
}

/** Nyalakan/matikan untuk satu nomor. Menyala: dokumen langsung ditulis. Mati: dokumennya dihapus. */
export async function setNomorSinkronAa(numberId: number, aktif: boolean): Promise<void> {
  const ids = new Set(await nomorSinkronAa());
  if (aktif) ids.add(numberId);
  else ids.delete(numberId);
  await setSetting(KUNCI_NOMOR, JSON.stringify([...ids].sort((a, b) => a - b)));
  if (aktif) await jalankanAa();
  else {
    const sql = await db();
    await sql`DELETE FROM documents WHERE number_id = ${numberId} AND nama_berkas = ${PENANDA}`;
  }
}

export async function statusSinkronAa(): Promise<StatusAa> {
  try {
    return JSON.parse((await getSetting(KUNCI_STATUS)) ?? "null") ?? { waktu: null, karakter: 0, produk: 0, galat: null };
  } catch {
    return { waktu: null, karakter: 0, produk: 0, galat: null };
  }
}

// ---------- Penjadwalan ----------

/** Minta tarikan; sinyal beruntun dalam JEDA_MS digabung jadi satu. */
export function mintaSinkronAa(): void {
  if (st.jeda) clearTimeout(st.jeda);
  st.jeda = setTimeout(() => {
    st.jeda = null;
    void jalankanAa();
  }, skala(JEDA_MS));
  st.jeda.unref?.();
}

/** Dipanggil sekali saat server mulai. */
export function mulaiSinkronAa(): void {
  if (st.jaga) return;
  mintaSinkronAa();
  st.jaga = setInterval(mintaSinkronAa, JAGA_MS);
  st.jaga.unref?.();
}

/** Satu tarikan pada satu waktu; permintaan yang datang saat berjalan diulang sekali sesudahnya. */
export function jalankanAa(): Promise<void> {
  if (st.jalan) {
    st.ulang = true;
    return st.jalan;
  }
  st.jalan = tarik()
    .catch(async (e) => {
      const s = await statusSinkronAa();
      await setSetting(KUNCI_STATUS, JSON.stringify({ ...s, galat: e instanceof Error ? e.message : String(e) })).catch(() => {});
      console.error("[sinkron-aa] gagal:", e instanceof Error ? e.message : e);
    })
    .finally(() => {
      st.jalan = null;
      if (st.ulang) {
        st.ulang = false;
        mintaSinkronAa();
      }
    });
  return st.jalan;
}

// ---------- Tarik dan tulis ----------

interface Langkah {
  judul: string;
  teks: string;
}
export interface ProdukAa {
  id: string;
  jenis: "produk" | "paket";
  nama: string;
  kategori: string;
  subjudul: string;
  label: string;
  harga: number | null;
  hargaCoret: number | null;
  link: string;
  kataKunci: string[];
  judul: string;
  deskripsi: string;
  keunggulan: string[];
  masalah: string[];
  isiJudul: string;
  isi: Langkah[];
  dapat: string[];
  langkah: Langkah[];
  cocok: string[];
  faq: { t: string; j: string }[];
  voucher: { judul: string; keterangan: string } | null;
  isiPaket: string[];
  teksHalaman: string;
}
export interface DataAa {
  versi: number;
  situs: string;
  toko: string;
  bagian: { judul: string; isi: string; kunci: string }[];
  produk: ProdukAa[];
  dibuat: string;
  hash: string;
}

interface Etag {
  etag: string;
  hash: string;
}

async function ambil(url: string, etag: string | null): Promise<DataAa | null> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "ChatGerCep-sinkron", ...(etag ? { "If-None-Match": etag } : {}) },
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (res.status === 304) return null;
  if (!res.ok) throw new Error(`akbaralatas.com menjawab HTTP ${res.status}`);
  const data = (await res.json()) as DataAa;
  if (!data || data.versi !== 1 || !Array.isArray(data.produk) || !Array.isArray(data.bagian)) throw new Error("format /pengetahuan.json tidak dikenal");
  if (!data.produk.length) throw new Error("data produk kosong, dokumen lama dipertahankan");
  return Object.assign(data, { etag: res.headers.get("etag") });
}

async function tarik(): Promise<void> {
  const ids = await nomorSinkronAa();
  if (!ids.length) return;
  const { url } = konfigurasiAa();
  // If-None-Match hanya kalau semua nomor sudah memegang dokumen tarikan terakhir (nomor baru butuh badan lengkap)
  let lama: Etag | null = null;
  try {
    lama = JSON.parse((await getSetting(KUNCI_ETAG)) ?? "null");
  } catch {
    lama = null;
  }
  let pakaiEtag = false;
  if (st.penuh) lama = null; // proses baru: susun ulang dari badan lengkap sekali
  if (lama?.etag) {
    const sql = await db();
    const [r] = await sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM settings WHERE kunci = ANY(${ids.map((id) => `${KUNCI_HASH}${id}`)}) AND nilai = ${lama.hash}`;
    pakaiEtag = r.n === ids.length;
  }
  const data = (await ambil(url, pakaiEtag ? lama!.etag : null)) as (DataAa & { etag?: string | null }) | null;
  const s = await statusSinkronAa();
  if (!data) {
    await setSetting(KUNCI_STATUS, JSON.stringify({ ...s, waktu: sekarang(), galat: null } satisfies StatusAa));
    return;
  }
  const teks = rapikanTeks(susunTeksAa(data));
  const hash = createHash("sha256").update(teks).digest("hex");
  await perbaruiDokumenOtomatis({ penanda: PENANDA, judul: JUDUL, kunciHash: KUNCI_HASH, ids, teks, hash });
  st.penuh = false;
  if (data.etag) await setSetting(KUNCI_ETAG, JSON.stringify({ etag: data.etag, hash } satisfies Etag));
  await setSetting(KUNCI_STATUS, JSON.stringify({ waktu: sekarang(), karakter: teks.length, produk: data.produk.length, galat: null } satisfies StatusAa));
}

// ---------- Susun teks knowledge ----------

const rp = (n: number): string => `Rp${Math.round(n).toLocaleString("id-ID")}`;
const titik = (s: string): string => s.trim().replace(/([^.!?:])$/, "$1.");

/** Baris yang terlalu panjang dipecah di akhir kalimat, supaya satu kartu tetap satu potongan pencarian. */
function pecah(baris: string): string[] {
  const out: string[] = [];
  let sisa = baris.trim();
  while (sisa.length > MAKS_BARIS) {
    const jendela = sisa.slice(0, MAKS_BARIS);
    const t = Math.max(jendela.lastIndexOf(". "), jendela.lastIndexOf("; "), jendela.lastIndexOf("? "));
    const batas = t > MAKS_BARIS / 3 ? t + 1 : jendela.lastIndexOf(" ") > 0 ? jendela.lastIndexOf(" ") : MAKS_BARIS;
    out.push(sisa.slice(0, batas).trim());
    sisa = sisa.slice(batas).trim();
  }
  if (sisa) out.push(sisa);
  return out;
}

/** Kelompokkan baris jadi kartu <= MAKS_KARTU karakter; tiap kartu berdiri sendiri (judul, penutup & kata kunci diulang). */
function kartu(judul: string, baris: string[], kunci: string, penutup = ""): string[] {
  const hasil: string[] = [];
  let kini: string[] = [];
  const k = kunci.length > 260 ? kunci.slice(0, kunci.lastIndexOf(",", 260)) : kunci;
  const buat = (isi: string[], ke: number) => [`${judul}${ke > 1 ? ` (lanjutan ${ke})` : ""}`, ...isi, ...(penutup ? [penutup] : []), `Kata kunci: ${k}`].join("\n");
  for (const b of baris.flatMap(pecah)) {
    if (kini.length && buat([...kini, b], hasil.length + 1).length > MAKS_KARTU) {
      hasil.push(buat(kini, hasil.length + 1));
      kini = [];
    }
    kini.push(b);
  }
  if (kini.length || !hasil.length) hasil.push(buat(kini, hasil.length + 1));
  return hasil;
}

function hargaTeks(p: ProdukAa): string {
  if (p.harga === null) return "belum dijual, harga belum diumumkan";
  return `${rp(p.harga)}${p.hargaCoret ? ` (harga normal ${rp(p.hargaCoret)})` : ""}, sekali bayar`;
}

/** Baris teks bagian -> butir; baris lanjutan (mis. "  J: ..." di FAQ) digabung ke butir sebelumnya. */
function butir(isi: string): string[] {
  const out: string[] = [];
  for (const b of isi.split("\n")) {
    if (!b.trim()) continue;
    if (/^\s+\S/.test(b) && out.length) out[out.length - 1] += ` ${b.trim()}`;
    else out.push(b.trim());
  }
  return out;
}

/** Susun data toko jadi kartu-kartu teks yang ramah pencarian (satu topik per kartu, link & kata kunci di tiap kartu). */
export function susunTeksAa(d: DataAa): string {
  const situs = d.situs.replace(/\/+$/, "");
  const semua: string[] = [];
  const satuan = d.produk.filter((p) => p.jenis === "produk");
  const paket = d.produk.filter((p) => p.jenis === "paket");
  const allIn = paket.find((p) => p.id === "all-in");

  // Aturan link & cara beli (yang paling sering ditanya pelanggan WhatsApp)
  semua.push(
    ...kartu(
      "Cara beli produk akbaralatas.com dan link landing page",
      [
        `Semua produk ${d.toko} dijual di website ${situs}. Setiap produk punya landing page (halaman penjualan) sendiri berisi penjelasan lengkap, harga terbaru, dan tombol beli ke checkout.`,
        "Kalau pelanggan tanya cara beli, beli di mana, minta link, mau order, atau tertarik dengan produk tertentu: kirim link landing page produk itu persis seperti di data ini, lalu bilang tinggal klik tombol beli di halaman tersebut. Jangan mengarang atau mengubah link.",
        "Langkah beli: buka link landing page produknya, klik tombol beli, isi nama, email, dan nomor WhatsApp di checkout (akses produk dikirim ke email itu), lalu bayar. Setelah lunas produk langsung masuk Member Area dan dikirim ke email, tanpa perlu kirim bukti transfer.",
        `Kalau produk yang dimaksud belum jelas, tanya dulu kebutuhannya lalu kirim link produk yang paling cocok, atau kirim link katalog semua produk: ${situs}/`,
        ...(allIn ? [`Pertanyaan paket semua produk, bundling, atau beli semua sekaligus: kirim link ${allIn.nama} ${allIn.link}`] : []),
      ],
      "cara beli, beli di mana, belinya gimana, cara order, cara pesan, minta link, link produk, link beli, landing page, website, katalog, order, checkout, mau beli"
    )
  );

  // Batas info isi produk: nilai jualnya ada di materi (aturan tegasnya juga dipasang di sistem AI, knowledge.ts)
  semua.push(
    ...kartu(
      "Batas menjelaskan isi produk (materi berbayar)",
      [
        `Semua produk ${d.toko} adalah produk digital berbayar. Yang boleh disampaikan: apa yang didapat, manfaat, cocok untuk siapa, kebutuhan alat, harga, dan garis besar isi (judul bab/fitur) seperti di landing page.`,
        "Yang TIDAK boleh disampaikan di chat: langkah detail, rumus, strategi, prompt, template, skrip, contoh jadi, atau isi tiap bab, termasuk saat pelanggan minta bocoran, minta sedikit contoh, atau mengaku sudah beli. Jangan juga menggantinya dengan tutorial buatan sendiri.",
        "Jawab dengan satu kalimat gambaran umum, bilang langkah lengkapnya ada di produk, lalu kirim link landing page produknya. Pembeli yang mentok saat praktek: minta nomor pesanan atau email pembelian, lalu serahkan ke tim.",
      ],
      "ajarin, ajari, caranya gimana, cara bikin, step by step, langkah-langkah, tutorial, contoh prompt, prompt-nya, minta prompt, template, bocoran, bocorin, kasih contoh, isi ebook, isi materi, rumusnya, gratis aja, spill"
    )
  );

  // Daftar semua produk + harga + link, per kategori
  const kategori = new Map<string, ProdukAa[]>();
  for (const p of satuan) {
    if (!kategori.has(p.kategori)) kategori.set(p.kategori, []);
    kategori.get(p.kategori)!.push(p);
  }
  const barisDaftar = (p: ProdukAa) => `- ${p.nama}: ${hargaTeks(p)}. Link: ${p.link}`;
  semua.push(
    ...kartu(
      `Daftar semua produk akbaralatas.com (${satuan.length} produk satuan${paket.length ? ` + ${paket.length} paket` : ""})`,
      [
        `Ini daftar lengkap produk yang dijual di ${situs}. Produk yang tidak ada di daftar ini tidak dijual. Kategorinya: ${[...kategori.keys()].join(", ")}${paket.length ? ", dan Paket" : ""}.`,
        ...[...kategori].map(([k, ps]) => `- ${k}: ${ps.map((p) => p.nama).join(", ")}.`),
        ...(paket.length ? [`- Paket: ${paket.map((p) => p.nama).join(", ")}.`] : []),
      ],
      "produk apa saja, jual apa aja, ada produk apa, daftar produk, list produk, katalog, semua produk, pilihan produk, kategori"
    )
  );
  for (const [k, ps] of kategori)
    semua.push(...kartu(`Harga dan link produk kategori ${k}`, ps.map(barisDaftar), `daftar harga, price list, harga, berapa, link, ${k.toLowerCase()}, ${ps.map((p) => p.nama.toLowerCase()).join(", ")}`));
  if (paket.length) semua.push(...kartu("Harga dan link paket", paket.map(barisDaftar), "paket, bundling, bundle, paket hemat, paket lengkap, beli semua, harga paket"));

  // Per produk / paket
  for (const p of d.produk) {
    const kunci = [p.nama.toLowerCase(), ...p.kataKunci.map((x) => x.toLowerCase())].join(", ");
    const link = `Link beli ${p.nama}: ${p.link}`;
    const utama = [
      `${p.nama} adalah ${p.jenis === "paket" ? "paket" : "produk digital"} dari ${d.toko}${p.jenis === "produk" ? `, kategori ${p.kategori}` : ""}.${p.subjudul ? ` ${titik(p.subjudul)}` : ""}`,
      `- Harga ${p.nama}: ${hargaTeks(p)}.`,
      `- Landing page (link beli): ${p.link}`,
      `- Cara beli: buka ${p.link}, klik tombol beli, isi data di checkout, lalu bayar.`,
      ...(p.label ? [`- Label di website: ${p.label}.`] : []),
      ...(p.judul ? [`- ${titik(p.judul)}`] : []),
      ...(p.isiPaket.length ? [`- Isi ${p.nama} (${p.isiPaket.length} produk): ${p.isiPaket.join(", ")}.`] : []),
      ...(p.voucher ? [`- Bonus voucher: ${p.voucher.judul}. ${p.voucher.keterangan}`.trim()] : []),
      `- Isi lengkap materi ${p.nama} hanya untuk pembeli: di chat cukup garis besar & manfaatnya, lalu kirim link belinya.`,
    ];
    semua.push(...kartu(`Produk: ${p.nama}`, utama, `${kunci}, harga, berapa, link, beli, cara beli, order`));

    const jelas = [
      ...(p.deskripsi ? [titik(p.deskripsi)] : []),
      ...p.keunggulan.map((x) => `- Keunggulan: ${x}`),
      ...p.masalah.map((x) => `- Masalah yang dibereskan: ${x}`),
      ...(p.cocok.length ? [`- Cocok buat: ${p.cocok.join(", ")}.`] : []),
    ];
    if (jelas.length) semua.push(...kartu(`Penjelasan ${p.nama}`, jelas, `${kunci}, apa itu, isinya apa, cocok buat siapa, manfaat, kelebihan`, link));

    const isi = [
      ...p.isi.map((x) => `- ${p.isiJudul ? "" : "Isi: "}${x.judul}${x.teks ? `: ${x.teks}` : ""}`),
      ...p.dapat.map((x) => `- Yang didapat: ${x}`),
      ...p.langkah.map((x, i) => `${i + 1}. ${x.judul}${x.teks ? `: ${x.teks}` : ""}`),
    ];
    if (isi.length) semua.push(...kartu(`Isi dan yang didapat ${p.nama}${p.isiJudul ? ` (${p.isiJudul})` : ""}`, isi, `${kunci}, isi, dapat apa, materi, bab, modul, cara pakai, langkah`, link));

    if (p.faq.length) semua.push(...kartu(`Tanya jawab ${p.nama}`, p.faq.map((f) => `- T: ${f.t} J: ${f.j}`), `${kunci}, pertanyaan, bisa, gimana, apakah, perlu, harus`, link));

    if (p.teksHalaman) semua.push(...kartu(`Isi halaman penjualan ${p.nama}`, p.teksHalaman.split("\n").filter((b) => b.trim()), kunci, `${link} (harga resmi: ${hargaTeks(p)})`));
  }

  // Info toko, cara bayar, kelas member, Member Area, refund, S&K, FAQ, kontak
  for (const b of d.bagian) {
    const judul = `${b.judul.charAt(0)}${b.judul.slice(1).toLowerCase()} (akbaralatas.com)`;
    semua.push(...kartu(judul, butir(b.isi), b.kunci || b.judul.toLowerCase()));
  }
  return semua.join("\n\n");
}

export const DOKUMEN_OTOMATIS_AA = PENANDA;

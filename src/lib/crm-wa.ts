import "server-only";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { batasPertama, satuCrm } from "./crm";
import { kodeBayar } from "./tautan-bayar";
import { ALAMAT_BAYAR, KODE_TANPA_PAKET } from "./tautan-bayar-def";
import { JEDA_HUBUNGI_HARI, awalHariWib, chatPertama, statusTombol, teleponSah } from "./crm-def";
import {
  type ChatCrm,
  type DataInbox,
  type PesanCrm,
  type PratinjauTemplat,
  type StatusPesanCrm,
  FOOTER_TEMPLAT,
  MAKS_BALASAN,
  MAKS_BIAYA_BALASAN,
  MAKS_BIAYA_TEMPLAT,
  TEMPLAT_CRM,
  contohTemplat,
  isiTemplat,
  jendelaBuka,
  type KodeFollowup,
  type KodeTemplat,
  KODE_TEMPLAT,
  TEMPLAT_FOLLOWUP,
  TEMPLAT_SEMUA,
  kodeDariMeta,
  rapi,
  komponenTemplat,
  pesanPindah,
  statusDariSendwia,
  statusNaik,
} from "./crm-wa-def";
import { db, getSetting, sekarang, setSetting, transaksi } from "./db";
import { kirimNotifAdmin } from "./notifikasi";
import { PenggunaError } from "./pengguna";
import { dekripsiKredensial, enkripsiKredensial, samarkan } from "./rahasia";
import { GalatSendwia, jelaskan, sendwia, tandaSahSendwia } from "./sendwia";
import { siapkanNomorCrm, nomorById } from "./numbers";
import { POLA_STOP, POLA_STOP_PENDEK } from "./followup-def";
import { type Foto, MAKS_FOTO_BYTE, MIME_FOTO } from "./types";
import { type Audio, type JalurLuar, MAKS_SUARA, WaError, ackDariLuar, digitWa, kabariDariLuar, pasangJalurLuar } from "./wa";

/**
 * WhatsApp resmi untuk CRM internal lewat SendWia: satu nomor Official milik ChatGerCep, terpisah dari nomor pelanggan dan
 * nomor CS/GercepBot.
 *
 * - Chat pertama dikirim otomatis (crm-wa-otomatis.ts) memakai template per keadaan akun (crm-wa-def.ts). Jeda per akun
 *   diperiksa di dalam transaksi berkunci, jadi satu akun tidak pernah disapa dua kali.
 * - Balasannya dijawab AI seperti nomor ChatGerCep biasa: nomor ini terdaftar di tabel numbers (jalur resmi, otak_dari =
 *   nomor CS) dan mendaftar ke wa.ts sebagai jalur luar "sendwia"; webhook diteruskan ke bridge.ts. Staf yang membalas dari
 *   Inbox mengambil alih: AI diam di chat itu selama jeda nomor.
 * - Alur (pilihan pemilik, 2026-12-18): nomor resmi hanya menyapa. Balasan pelanggan dijawab satu pesan berisi tautan ke
 *   nomor CS, lalu chatnya dilanjutkan AI di sana lewat Baileys (pindahkanKeCs), jadi biaya per pelanggan hanya template-nya.
 *   Dua nomor, bukan satu: pesan di nomor yang juga memakai Cloud API dilaporkan tidak terbaca Baileys
 *   (WhiskeySockets/Baileys#1686). Pilihan lain di panel: AI menjawab langsung di nomor resmi.
 * - "Stop" persis = SendWia memblokir kiriman ke nomor itu (berhenti); penolakan lain ("jangan chat saya") = tidak pernah
 *   disapa lagi (stop_pada), tapi pertanyaannya tetap dijawab.
 * - Nomor Unofficial (scan QR) di akun SendWia yang sama tidak pernah dipakai: hanya akun gateway "official" yang bisa
 *   dipilih, dan webhook dari akun lain diabaikan.
 */

const KUNCI_KRED = "crm_wa_kredensial";
const KUNCI_TEMPLAT = "crm_wa_templat";
const KUNCI_PINDAH = "crm_wa_pindah";

interface Kred {
  apiKey: string;
  uji: boolean;
  akun: string;
  nama: string;
  nomor: string;
  webhookId: string | null;
  webhookRahasia: string;
  webhookKunci: string;
  sejak: number;
  /** Baris numbers milik nomor ini (riwayat AI & pengaturannya). */
  numberId?: number;
}

export interface TemplatTersimpan {
  id: number;
  status: string;
  kategori: string | null;
  alasan: string | null;
  /** Nama di Meta: template versi lama tidak dipakai mengirim isi versi baru. */
  meta?: string | null;
}
type PetaTemplat = Partial<Record<KodeTemplat, TemplatTersimpan>>;

interface Memori {
  /** Naik tiap ada perubahan chat/pesan: polling Inbox tidak menyentuh database selama versinya sama. */
  versi: number;
  awal: string;
  saldo: { pada: number; nilai: number | null } | null;
  /** Status yang datang lewat webhook sebelum id pesannya sempat disimpan. */
  statusDini: Map<string, { status: StatusPesanCrm; galat: string | null }>;
  /** Nomor resmi yang sedang tersambung (dibaca wa.ts & bridge.ts tiap pesan, tanpa I/O). */
  nomor?: { id: number; sesi: string; wa: string; nama: string; sejak: number } | null;
  konteks?: Map<number, { pada: number; teks: string | null }>;
  rantai?: Promise<void>;
  /** Cek status template berikutnya (ms). */
  cekTemplatPada?: number;
}
const g = globalThis as unknown as { __crmWa?: Memori };
const m: Memori = (g.__crmWa ??= { versi: 0, awal: randomBytes(4).toString("hex"), saldo: null, statusDini: new Map() });
const berubah = (): void => void m.versi++;
export const versiInbox = (): string => `${m.awal}-${m.versi}`;

// ---------- Sambungan ----------

async function kred(): Promise<Kred | null> {
  const s = await getSetting(KUNCI_KRED);
  if (!s) return null;
  try {
    return JSON.parse(dekripsiKredensial(s)) as Kred;
  } catch {
    console.error("[crm-wa] kredensial SendWia tidak bisa dibuka (RAHASIA_KREDENSIAL berubah?)");
    return null;
  }
}
async function wajibKred(): Promise<Kred> {
  const k = await kred();
  if (!k) throw new PenggunaError("WhatsApp resmi belum disambungkan. Buka tab WhatsApp resmi.");
  return k;
}

/** Cukup untuk menampilkan/menyembunyikan tombol: dari memori, tanpa jaringan. */
export const resmiTersambung = async (): Promise<boolean> => (await kred()) !== null;

interface AkunSendwia {
  id: string;
  name?: string;
  phone_number?: string;
  gateway?: string;
  status?: string;
  waba_mode?: string | null;
}

const asalPublik = (): string => (process.env.APP_URL || "https://chatgercep.com").trim().replace(/\/+$/, "");

const EVENT = ["message.received", "message.status", "message.failed", "message.sent_from_phone", "message.sent_by_agent", "contact.opted_out", "contact.opted_in"];

/** Periksa key, pilih nomor Official, dan daftarkan webhook. Nomor lebih dari satu: `akunId` menentukan. */
export async function sambungkan(apiKeyMentah: string, akunId?: string): Promise<{ nama: string; nomor: string; pilihan?: { id: string; nama: string; nomor: string }[] }> {
  const apiKey = apiKeyMentah.trim();
  if (!/^swk_[A-Za-z0-9_-]{8,200}$/.test(apiKey)) throw new PenggunaError("API key SendWia harus diawali swk_.");
  const [saya, akun] = await Promise.all([
    sendwia<{ data?: { livemode?: boolean } }>(apiKey, "GET", "/me"),
    sendwia<{ data?: AkunSendwia[] }>(apiKey, "GET", "/accounts"),
  ]);
  const resmi = (Array.isArray(akun.data) ? akun.data : []).filter((a) => a.gateway === "official" && typeof a.id === "string");
  if (!resmi.length)
    throw new PenggunaError("Belum ada nomor Official di akun SendWia ini. Tambah device Official (Sistem TopUp) dulu. Nomor Unofficial tidak dipakai di CRM karena berisiko diblokir.");
  const pilih = akunId ? resmi.find((a) => a.id === akunId) : resmi.length === 1 ? resmi[0] : undefined;
  if (!pilih) return { nama: "", nomor: "", pilihan: resmi.map((a) => ({ id: a.id, nama: a.name ?? a.id, nomor: a.phone_number ?? "" })) };
  if (pilih.waba_mode && pilih.waba_mode !== "managed")
    throw new PenggunaError("Nomor ini memakai Pembayaran Mandiri (butuh kartu di Meta). Ganti ke Sistem TopUp di SendWia, lalu sambungkan lagi.");

  const waId = (pilih.phone_number ?? "").replace(/\D/g, "");
  if (!teleponSah(waId)) throw new PenggunaError("Nomor Official ini belum selesai didaftarkan di SendWia.");
  const lama = await kred();
  const webhookKunci = randomBytes(24).toString("base64url");
  const w = await sendwia<{ data?: { id?: string; initial_secret?: string } }>(apiKey, "POST", "/webhooks", {
    url: `${asalPublik()}/api/wa/sendwia/${webhookKunci}`,
    events: EVENT,
    account_ids: [pilih.id],
    include_groups: false,
    description: "ChatGerCep CRM",
  });
  if (!w.data?.id || !w.data.initial_secret) throw new PenggunaError("SendWia tidak mengembalikan rahasia webhook. Coba lagi.");
  const baru: Kred = {
    apiKey,
    uji: saya.data?.livemode === false,
    akun: pilih.id,
    nama: pilih.name ?? "Nomor CRM",
    nomor: waId,
    webhookId: w.data.id,
    webhookRahasia: w.data.initial_secret,
    webhookKunci,
    sejak: sekarang(),
    numberId: (await siapkanNomorCrm(lama?.numberId ?? null, waId, await nomorCs())).id,
  };
  await setSetting(KUNCI_KRED, enkripsiKredensial(JSON.stringify(baru)));
  m.saldo = null;
  await muatCrmWa();
  if (lama?.webhookId) await sendwia(lama.apiKey, "DELETE", `/webhooks/${encodeURIComponent(lama.webhookId)}`).catch(() => {});
  await sinkronTemplat().catch(() => {});
  return { nama: baru.nama, nomor: baru.nomor };
}

/** Lepas sambungan. Riwayat chat tetap ada; nomor di SendWia tidak disentuh. */
export async function putuskan(): Promise<void> {
  const k = await kred();
  await setSetting(KUNCI_KRED, "");
  await setSetting(KUNCI_TEMPLAT, "");
  m.saldo = null;
  m.nomor = null;
  if (k?.webhookId) await sendwia(k.apiKey, "DELETE", `/webhooks/${encodeURIComponent(k.webhookId)}`).catch(() => {});
}

/** Nomor CS ChatGerCep yang pengetahuannya dipakai AI di nomor resmi; null = belum ada nomor CS. */
async function nomorCs(): Promise<number | null> {
  const { nomorCsChatGercep } = await import("./followup");
  return [...(await nomorCsChatGercep())].sort((a, b) => a - b)[0] ?? null;
}

/** Muat nomor resmi ke memori; dipanggil saat server mulai dan setelah (sambung ulang). Otak nomor CS ikut disegarkan. */
export async function muatCrmWa(): Promise<void> {
  const k = await kred();
  if (!k?.nomor) {
    m.nomor = null;
    return;
  }
  const n = await siapkanNomorCrm(k.numberId ?? null, k.nomor, await nomorCs());
  if (k.numberId !== n.id) await setSetting(KUNCI_KRED, enkripsiKredensial(JSON.stringify({ ...k, numberId: n.id })));
  m.nomor = { id: n.id, sesi: n.sesi, wa: k.nomor, nama: k.nama, sejak: Date.now() };
}

export interface StatusAiCrm {
  /** Nama nomor CS yang melanjutkan chat (dan pengetahuannya dipakai AI); null = belum ada. */
  otak: string | null;
  /** true = balasan dipindahkan ke nomor CS (Baileys); false = AI menjawab langsung di nomor resmi. */
  pindah: boolean;
}
const modePindah = async (): Promise<boolean> => (await getSetting(KUNCI_PINDAH)) !== "0";
export async function setPindah(aktif: boolean): Promise<void> {
  await setSetting(KUNCI_PINDAH, aktif ? "1" : "0");
}
export async function statusAiCrm(): Promise<StatusAiCrm | null> {
  const n = m.nomor ? await nomorById(m.nomor.id) : undefined;
  if (!n) return null;
  const otak = n.otak_dari ? await nomorById(n.otak_dari) : undefined;
  return { otak: otak?.wa_id ? otak.label : null, pindah: await modePindah() };
}

const UMUR_SALDO_MS = 60_000;
async function saldo(k: Kred): Promise<number | null> {
  if (m.saldo && Date.now() - m.saldo.pada < UMUR_SALDO_MS) return m.saldo.nilai;
  const r = await sendwia<{ data?: { spendable?: number; amount?: number } }>(k.apiKey, "GET", "/balance").catch(() => null);
  const n = Number(r?.data?.spendable ?? r?.data?.amount);
  const nilai = r && Number.isFinite(n) ? n : null;
  m.saldo = { pada: Date.now(), nilai };
  return nilai;
}

export interface StatusCrmWa {
  nama: string;
  nomor: string;
  key: string;
  uji: boolean;
  sejak: number;
  saldo: number | null;
  /** null = SendWia tidak menjawab. */
  terhubung: boolean | null;
}
export async function statusCrmWa(): Promise<StatusCrmWa | null> {
  const k = await kred();
  if (!k) return null;
  const [s, a] = await Promise.all([saldo(k), sendwia<{ data?: AkunSendwia[] }>(k.apiKey, "GET", "/accounts").catch(() => null)]);
  return {
    nama: k.nama,
    nomor: k.nomor,
    key: samarkan(k.apiKey),
    uji: k.uji,
    sejak: k.sejak,
    saldo: s,
    terhubung: a ? (a.data ?? []).some((x) => x.id === k.akun && x.status === "connected") : null,
  };
}

// ---------- Template ----------

export async function petaTemplat(): Promise<PetaTemplat> {
  try {
    const peta = JSON.parse((await getSetting(KUNCI_TEMPLAT)) || "{}") as PetaTemplat;
    for (const k of KODE_TEMPLAT) if (peta[k] && peta[k].meta !== TEMPLAT_SEMUA[k].metaNama) delete peta[k];
    return peta;
  } catch {
    return {};
  }
}

interface TemplatSendwia {
  id: number;
  meta_name?: string | null;
  status?: string | null;
  category?: string | null;
  rejection_reason?: string | null;
}
const simpanBentuk = (t: TemplatSendwia, meta: string): TemplatTersimpan => ({ meta, id: t.id, status: t.status ?? "PENDING", kategori: t.category ?? null, alasan: t.rejection_reason ?? null });

export async function sinkronTemplat(): Promise<PetaTemplat> {
  const k = await wajibKred();
  const r = await sendwia<{ data?: { data?: TemplatSendwia[] } }>(k.apiKey, "GET", `/templates?gateway=official&status=all&from=${encodeURIComponent(k.akun)}`);
  const peta: PetaTemplat = {};
  for (const t of r.data?.data ?? []) {
    const kd = kodeDariMeta(t.meta_name);
    if (kd && Number.isInteger(t.id)) peta[kd] = simpanBentuk(t, TEMPLAT_SEMUA[kd].metaNama);
  }
  Object.assign(peta, await statusDariMeta(k, peta));
  await setSetting(KUNCI_TEMPLAT, JSON.stringify(peta));
  return peta;
}

/**
 * Daftar template berisi status yang tersimpan di SendWia; refresh=true menariknya dari Meta. Hanya yang masih menunggu
 * yang ditanyakan. Yang gagal ditanyakan tidak ikut dikembalikan, jadi status lamanya tetap.
 */
async function statusDariMeta(k: Kred, peta: PetaTemplat): Promise<PetaTemplat> {
  const hasil: PetaTemplat = {};
  await Promise.all(
    KODE_TEMPLAT.map(async (kd) => {
      const lama = peta[kd];
      if (!lama || ["APPROVED", "REJECTED", "DRAFT"].includes(lama.status.toUpperCase())) return;
      const r = await sendwia<{ data?: TemplatSendwia }>(k.apiKey, "GET", `/templates/${lama.id}?refresh=true`).catch(() => null);
      if (r?.data?.status) hasil[kd] = { ...lama, status: r.data.status, kategori: r.data.category ?? lama.kategori, alasan: r.data.rejection_reason ?? null };
    }),
  );
  return hasil;
}

const JEDA_CEK_TEMPLAT_MS = 10 * 60_000;
/** Dipanggil berkala: template yang baru disetujui langsung bisa dipakai tanpa menekan Perbarui status. true = ada yang berubah. */
export async function segarkanTemplatMenunggu(): Promise<boolean> {
  if (Date.now() < (m.cekTemplatPada ?? 0)) return false;
  m.cekTemplatPada = Date.now() + JEDA_CEK_TEMPLAT_MS;
  const k = await kred();
  if (!k) return false;
  const baru = await statusDariMeta(k, await petaTemplat());
  // Dibaca ulang: pengajuan bisa berjalan selagi Meta ditanya, dan hasilnya tidak boleh tertimpa.
  const peta = await petaTemplat();
  const berganti = KODE_TEMPLAT.filter((kd) => baru[kd] && peta[kd]?.id === baru[kd].id && peta[kd].status !== baru[kd].status);
  if (!berganti.length) return false;
  for (const kd of berganti) peta[kd] = baru[kd];
  await setSetting(KUNCI_TEMPLAT, JSON.stringify(peta));
  return true;
}

/** Ajukan template yang belum ada ke Meta, dan ajukan ulang yang ditolak/draf. Satu gagal tidak menghentikan yang lain. */
export async function ajukanTemplat(): Promise<{ diajukan: number; gagal: string[] }> {
  const k = await wajibKred();
  const peta = await sinkronTemplat();
  let diajukan = 0;
  const gagal: string[] = [];
  for (const kd of KODE_TEMPLAT) {
    const t = TEMPLAT_SEMUA[kd];
    const ada = peta[kd];
    if (ada && !["REJECTED", "DRAFT"].includes(ada.status.toUpperCase())) continue;
    try {
      const r = ada
        ? await sendwia<{ data?: TemplatSendwia }>(k.apiKey, "POST", `/templates/${ada.id}/submit`, { account: k.akun, category: t.kategori })
        : await sendwia<{ data?: TemplatSendwia }>(
            k.apiKey,
            "POST",
            "/templates",
            {
              gateway: "official",
              account: k.akun,
              name: t.nama,
              meta_name: t.metaNama,
              category: t.kategori,
              language: "id",
              body: t.isi,
              examples: contohTemplat(t),
              footer: FOOTER_TEMPLAT,
              ...(t.tombol ? { buttons: [{ type: "URL", text: t.tombol, url: `${ALAMAT_BAYAR}{{1}}`, example: "a1-3-fq9-contohkodebayar1" }] } : {}),
            },
          );
      if (r.data && Number.isInteger(r.data.id)) peta[kd] = simpanBentuk(r.data, t.metaNama);
      diajukan++;
    } catch (e) {
      gagal.push(`${t.nama}: ${e instanceof PenggunaError ? e.message : "gagal diajukan"}`);
    }
  }
  await setSetting(KUNCI_TEMPLAT, JSON.stringify(peta));
  return { diajukan, gagal };
}

// ---------- Kirim template dari daftar akun ----------

interface Preflight {
  sendable?: boolean;
  reasons?: { code?: string; message?: string }[];
  price?: { total?: number; free_reason?: string | null } | null;
  balance?: { current?: number } | null;
}

async function siapkanTemplat(userId: number) {
  const b = await satuCrm(userId);
  if (!b) throw new PenggunaError("Akun tidak ditemukan.");
  if (!b.telepon) throw new PenggunaError("Akun ini belum punya nomor WhatsApp.");
  if (b.telepon === m.nomor?.wa) throw new PenggunaError("Nomor akun ini sama dengan nomor WhatsApp resmi CRM.");
  const t = TEMPLAT_CRM[b.keadaan];
  const nilai = t.nilai(b, sekarang());
  const komponen = komponenTemplat(nilai, t.tombol && (b.paketId ? kodeBayar(b.id, b.paketId) : KODE_TANPA_PAKET));
  return { b, telepon: b.telepon, komponen, tombol: t.tombol, isi: isiTemplat(t, nilai), templat: (await petaTemplat())[b.keadaan] };
}

/** Isi, harga, dan boleh-tidaknya sebelum staf menekan kirim (preflight SendWia: gratis, tidak mengirim apa pun). */
export async function pratinjauTemplat(userId: number): Promise<PratinjauTemplat> {
  const k = await wajibKred();
  const { b, telepon, komponen, tombol, isi, templat } = await siapkanTemplat(userId);
  const dasar = { keadaan: b.keadaan, nama: b.nama || b.email, telepon, isi, footer: FOOTER_TEMPLAT, tombol, uji: k.uji };
  const kosong = { harga: null, gratis: false, saldo: null };
  if (!templat) return { ...dasar, ...kosong, boleh: false, kode: "template_missing", alasan: "Template untuk keadaan ini belum diajukan. Ajukan dulu di tab WhatsApp resmi." };
  const r = await sendwia<{ data?: Preflight }>(k.apiKey, "POST", "/messages/preflight", { from: k.akun, to: telepon, type: "template", template_id: templat.id, components: komponen });
  const p = r.data ?? {};
  const harga = Number.isFinite(Number(p.price?.total)) && p.price?.total != null ? Math.ceil(Number(p.price.total)) : null;
  const alasan = p.reasons?.[0];
  const mahal = harga !== null && harga > MAKS_BIAYA_TEMPLAT;
  return {
    ...dasar,
    harga,
    gratis: harga === 0,
    saldo: Number.isFinite(Number(p.balance?.current)) && p.balance?.current != null ? Number(p.balance.current) : null,
    boleh: p.sendable === true && harga !== null && !mahal,
    kode: p.sendable !== true ? (alasan?.code ?? "ditolak") : harga === null || mahal ? "harga" : null,
    alasan: p.sendable !== true ? jelaskan(alasan?.code ?? "", alasan?.message) : harga === null ? "Harga pesan tidak diketahui, jadi tidak dikirim." : mahal ? "Harga pesan tidak wajar. Cek akun SendWia." : null,
  };
}

const kunciSah = (v: string): boolean => /^[A-Za-z0-9-]{16,64}$/.test(v);

/**
 * Kirim template satu akun. `harga` = hasil pratinjau; SendWia menolak bila biayanya lebih dari itu. `kunci` = token sekali
 * pakai: coba ulang dengan token yang sama tidak menjadi dua pesan. admin null = dikirim sistem (crm-wa-otomatis.ts, yang
 * memakai batas harian & anggarannya sendiri, bukan batas chat pertama per staf).
 */
export async function kirimTemplat(admin: { id: number } | null, userId: number, harga: number, kunci: string, isiDilihat: string): Promise<{ chatId: number; waId: string | null; telepon: string; isi: string }> {
  if (!kunciSah(kunci) || !Number.isInteger(harga) || harga < 0 || harga > MAKS_BIAYA_TEMPLAT) throw new PenggunaError("Data tidak valid.");
  const k = await wajibKred();
  const { b, telepon, komponen, tombol, isi, templat } = await siapkanTemplat(userId);
  if (!templat) throw new PenggunaError("Template untuk keadaan ini belum diajukan.");
  // Keadaan akun bisa berubah sejak dialog dibuka (mis. baru saja bayar): yang dikirim harus persis yang dilihat staf.
  if (isi !== isiDilihat) throw new PenggunaError("Keadaan akun ini baru berubah. Tutup lalu buka lagi untuk melihat pesan terbarunya.");
  const batas = await batasPertama();
  const kini = sekarang();
  const pertama = chatPertama(b.sumber);

  const catat = await transaksi(async (tx) => {
    // Dua staf (atau dua tab) bersamaan: jeda per akun dan kuota per staf diperiksa berurutan.
    await tx`SELECT pg_advisory_xact_lock(7391, ${userId})`;
    await tx`SELECT pg_advisory_xact_lock(7392, ${admin?.id ?? 0})`;
    const [sudah] = await tx<{ id: number; chat_id: number; status: string }[]>`SELECT id, chat_id, status FROM crm_wa_pesan WHERE kunci = ${kunci}`;
    if (sudah) return { ulang: true as const, chatId: sudah.chat_id };
    const [h] = await tx<{ pada: number | null; n: number }[]>`
      SELECT (SELECT MAX(pada) FROM crm_hubungi WHERE user_id = ${userId}) AS pada,
             (SELECT COUNT(DISTINCT user_id)::int FROM crm_hubungi WHERE admin_id = ${admin?.id ?? null} AND pertama AND pada >= ${awalHariWib(kini)}) AS n`;
    const st = statusTombol({ telepon, sumber: b.sumber, hubungiPada: h.pada }, kini, admin ? batas - h.n : 1);
    if (st === "jeda") throw new PenggunaError(`Akun ini baru dihubungi. Tunggu ${JEDA_HUBUNGI_HARI} hari sejak terakhir dihubungi.`);
    if (st !== "boleh") throw new PenggunaError("Batas chat pertama hari ini sudah habis.");
    const [ada] = await tx<{ berhenti: boolean; stop_pada: number | null; terakhir_pada: number }[]>`
      SELECT berhenti, stop_pada, terakhir_pada FROM crm_wa_chat WHERE telepon = ${telepon} FOR UPDATE`;
    if (ada?.berhenti || ada?.stop_pada) throw new PenggunaError(jelaskan("recipient_unsubscribed"));
    // Dua akun dengan nomor yang sama, atau chatnya masih berjalan: jangan disela template.
    if (!admin && ada && kini - ada.terakhir_pada < JEDA_HUBUNGI_HARI * 86400) throw new PenggunaError("Nomor ini masih dalam percakapan.");
    const [c] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_chat(telepon, user_id, nama, terakhir_pada, terakhir_teks) VALUES (${telepon}, ${userId}, ${b.nama || b.email}, ${kini}, ${isi.slice(0, 200)})
      ON CONFLICT (telepon) DO UPDATE SET user_id = EXCLUDED.user_id, nama = EXCLUDED.nama, terakhir_pada = EXCLUDED.terakhir_pada, terakhir_teks = EXCLUDED.terakhir_teks, terakhir_masuk = false
      RETURNING id`;
    const [hb] = await tx<{ id: number }[]>`INSERT INTO crm_hubungi(user_id, admin_id, keadaan, pertama, pada) VALUES (${userId}, ${admin?.id ?? null}, ${b.keadaan}, ${pertama}, ${kini}) RETURNING id`;
    const [p] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_pesan(chat_id, masuk, kunci, jenis, teks, status, otomatis, admin_id, hubungi_id, pada)
      VALUES (${c.id}, false, ${kunci}, 'template', ${`${isi}${tombol ? `\n\n[${tombol}]` : ""}\n\n${FOOTER_TEMPLAT}`}, 'mengirim', ${!admin}, ${admin?.id ?? null}, ${hb.id}, ${kini}) RETURNING id`;
    return { ulang: false as const, chatId: c.id, pesanId: p.id };
  });
  if (catat.ulang) return { chatId: catat.chatId, waId: null, telepon, isi };
  const waId = await kirimDanCatat(k, catat.pesanId, kunci, { from: k.akun, to: telepon, type: "template", template_id: templat.id, components: komponen, max_charge_idr: harga });
  if (m.nomor && waId) {
    const { catatKirimanAwal } = await import("./bridge");
    catatKirimanAwal({ numberId: m.nomor.id, sesi: m.nomor.sesi, telepon, nama: b.nama || null, teks: isi, waId });
  }
  return { chatId: catat.chatId, waId, telepon, isi };
}

/** Belum bisa dikirim sekarang (template, saldo, nomor, jeda): dicoba lagi nanti. */
export class TundaKirim extends Error {}
/** Tidak akan pernah terkirim ke orang ini. stop = ia meminta tidak dihubungi. */
export class TolakKirim extends Error {
  stop: boolean;
  constructor(pesan: string, stop = false) {
    super(pesan);
    this.stop = stop;
  }
}
/** Satu nomor telepon tidak menerima dua template dalam rentang ini, dari menu mana pun (CRM / Follow-up). */
const JEDA_TEMPLAT_DTK = 20 * 3600;

/**
 * Template follow-up (menu Follow-up WA) ke satu nomor. Pemilihan orang, jadwal, dan tahapnya diatur followup*.ts; di sini
 * hanya pengaman yang berlaku untuk nomor resmi. Dicatat di Inbox & crm_hubungi, jadi sapaan CRM tidak menyusul.
 */
export async function kirimTemplatFollowup(d: { kode: KodeFollowup; telepon: string | null; userId: number | null; nama: string | null; nilai: string[]; paketId?: number | null; sisaAnggaran: number }): Promise<{ id: string; teks: string; telepon: string }> {
  const k = await kred();
  if (!k) throw new TundaKirim("WhatsApp resmi belum disambungkan");
  const telepon = teleponSah(d.telepon);
  if (!telepon) throw new TolakKirim("Nomor WhatsApp-nya tidak diketahui");
  if (telepon === m.nomor?.wa) throw new TolakKirim("Nomor ini nomor WhatsApp resmi kita sendiri");
  const t = TEMPLAT_FOLLOWUP[d.kode];
  const templat = (await petaTemplat())[d.kode];
  if (templat?.status.toUpperCase() !== "APPROVED") throw new TundaKirim(templat ? `Template "${t.nama}" belum disetujui Meta` : `Template "${t.nama}" belum diajukan`);
  const nilai = d.nilai.map((v) => rapi(v));
  const isi = isiTemplat(t, nilai);
  const components = komponenTemplat(nilai, t.tombol && (d.userId && d.paketId ? kodeBayar(d.userId, d.paketId) : KODE_TANPA_PAKET));
  const badan = { from: k.akun, to: telepon, type: "template", template_id: templat.id, components };

  const { data: p = {} } = await sendwia<{ data?: Preflight }>(k.apiKey, "POST", "/messages/preflight", badan).catch((e) => {
    throw new TundaKirim(e instanceof Error ? e.message : "SendWia tidak menjawab");
  });
  if (p.sendable !== true) {
    const { code = "", message } = p.reasons?.[0] ?? {};
    const alasan = jelaskan(code, message);
    if (code === "recipient_unsubscribed") throw new TolakKirim(alasan, true);
    // Masalah penerimanya = berhenti; masalah nomor, saldo, atau template kita = tunggu.
    throw code.startsWith("recipient") ? new TolakKirim(alasan) : new TundaKirim(alasan);
  }
  const harga = p.price?.total != null ? Math.ceil(Number(p.price.total)) : NaN;
  if (!(harga >= 0) || harga > MAKS_BIAYA_TEMPLAT) throw new TundaKirim("Harga pesan tidak wajar atau tidak diketahui");
  if (harga > d.sisaAnggaran) throw new TundaKirim("Anggaran WhatsApp resmi hari ini tercapai");

  const kini = sekarang();
  const kunci = randomBytes(16).toString("hex");
  const pesanId = await transaksi(async (tx) => {
    const [c] = await tx<{ id: number; berhenti: boolean; stop_pada: number | null }[]>`
      INSERT INTO crm_wa_chat(telepon, user_id, nama, terakhir_pada) VALUES (${telepon}, ${d.userId}, ${d.nama}, 0)
      ON CONFLICT (telepon) DO UPDATE SET user_id = COALESCE(crm_wa_chat.user_id, EXCLUDED.user_id), nama = COALESCE(crm_wa_chat.nama, EXCLUDED.nama)
      RETURNING id, berhenti, stop_pada`;
    if (c.berhenti || c.stop_pada) throw new TolakKirim("Ia meminta tidak dihubungi lagi", true);
    const [baru] = await tx`SELECT 1 FROM crm_wa_pesan WHERE chat_id = ${c.id} AND jenis = 'template' AND status <> 'gagal' AND pada > ${kini - JEDA_TEMPLAT_DTK} LIMIT 1`;
    if (baru) throw new TundaKirim("Nomor ini baru saja dikirimi pesan dari nomor resmi");
    await tx`UPDATE crm_wa_chat SET terakhir_pada = ${kini}, terakhir_teks = ${isi.slice(0, 200)}, terakhir_masuk = false WHERE id = ${c.id}`;
    const [h] = d.userId ? await tx<{ id: number }[]>`INSERT INTO crm_hubungi(user_id, keadaan, pada) VALUES (${d.userId}, 'followup', ${kini}) RETURNING id` : [];
    const [x] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_pesan(chat_id, masuk, kunci, jenis, teks, status, otomatis, hubungi_id, pada)
      VALUES (${c.id}, false, ${kunci}, 'template', ${`${isi}${t.tombol ? `\n\n[${t.tombol}]` : ""}\n\n${FOOTER_TEMPLAT}`}, 'mengirim', true, ${h?.id ?? null}, ${kini}) RETURNING id`;
    return x.id;
  });
  const waId = await kirimDanCatat(k, pesanId, kunci, { ...badan, max_charge_idr: harga }).catch((e) => {
    // Belum pasti terkirim: tidak diulang supaya orang yang sama tidak menerima dua pesan.
    if (e instanceof Error && e.message.startsWith("Belum pasti")) throw new TolakKirim(e.message);
    throw e;
  });
  if (m.nomor && waId) {
    const { catatKirimanAwal } = await import("./bridge");
    catatKirimanAwal({ numberId: m.nomor.id, sesi: m.nomor.sesi, telepon, nama: d.nama, teks: isi, waId });
  }
  return { id: waId ?? `crm:${pesanId}`, teks: isi, telepon };
}

/** Status kiriman ala Baileys (0 gagal, 2 terkirim, 3 sampai, 4 dibaca) untuk pemantau follow-up. */
const ACK: Record<StatusPesanCrm, number> = { terima: 0, mengirim: 1, terkirim: 2, sampai: 3, dibaca: 4, gagal: 0 };
/** Status yang sudah tiba sebelum pemantau mengenal id ini (webhook mendahului jawaban kirim). */
export async function siarkanStatus(waId: string): Promise<void> {
  const sql = await db();
  const [p] = await sql<{ status: StatusPesanCrm }[]>`SELECT status FROM crm_wa_pesan WHERE wa_id = ${waId}`;
  if (p && m.nomor) ackDariLuar(m.nomor.sesi, waId, ACK[p.status]);
}

/** Nomor resmi untuk halaman & penjadwal follow-up (dari memori). */
export const nomorResmiCrm = async (): Promise<{ nama: string; nomor: string } | null> => {
  const k = await kred();
  return k ? { nama: k.nama, nomor: k.nomor } : null;
};

async function kirimDanCatat(k: Kred, pesanId: number, kunci: string, badan: Record<string, unknown>): Promise<string | null> {
  const sql = await db();
  berubah();
  try {
    const r = await sendwia<{ data?: { message_id?: string; charge?: { total?: number } } }>(k.apiKey, "POST", "/messages", badan, `crm-${kunci}`);
    const waId = r.data?.message_id || null;
    const dini = waId ? m.statusDini.get(waId) : undefined;
    if (waId) m.statusDini.delete(waId);
    const status: StatusPesanCrm = dini?.status ?? "terkirim";
    await sql`UPDATE crm_wa_pesan SET wa_id = ${waId}, status = ${status}, galat = ${dini?.galat ?? null}, biaya = ${Math.round(Number(r.data?.charge?.total ?? 0)) || 0} WHERE id = ${pesanId}`;
    m.saldo = null;
    return waId;
  } catch (e) {
    const pasti = e instanceof GalatSendwia && e.pasti;
    const pesan = e instanceof PenggunaError ? e.message : "Gagal dikirim.";
    const galat = pasti ? pesan : "Belum pasti terkirim: SendWia tidak menjawab. Cek Riwayat di SendWia sebelum mengirim lagi.";
    // Jelas ditolak = akun belum benar-benar dihubungi: jeda 3 hari & kuota staf dikembalikan. Tidak pasti = tetap terkunci.
    if (pasti) await sql`DELETE FROM crm_hubungi WHERE id = (SELECT hubungi_id FROM crm_wa_pesan WHERE id = ${pesanId})`;
    await sql`UPDATE crm_wa_pesan SET status = 'gagal', galat = ${galat} WHERE id = ${pesanId}`;
    // Waktu chat kembali ke pesan terakhir yang benar-benar ada; chat yang isinya hanya gagal (0) tidak tampil di Inbox.
    if (pasti)
      await sql`
        UPDATE crm_wa_chat c SET terakhir_pada = COALESCE((SELECT MAX(pada) FROM crm_wa_pesan WHERE chat_id = c.id AND status <> 'gagal'), 0)
         WHERE c.id = (SELECT chat_id FROM crm_wa_pesan WHERE id = ${pesanId})`;
    throw new PenggunaError(galat);
  } finally {
    berubah();
  }
}

// ---------- Inbox ----------

/** Balasan teks bebas: hanya dalam 24 jam sejak pelanggan terakhir chat. */
export async function balasChat(admin: { id: number }, chatId: number, teksMentah: string, kunci: string): Promise<void> {
  const teks = teksMentah.trim();
  if (!teks) throw new PenggunaError("Tulis pesannya dulu.");
  if (teks.length > MAKS_BALASAN) throw new PenggunaError(`Maksimal ${MAKS_BALASAN.toLocaleString("id-ID")} karakter.`);
  if (!kunciSah(kunci)) throw new PenggunaError("Data tidak valid.");
  const k = await wajibKred();
  const kini = sekarang();
  const catat = await transaksi(async (tx) => {
    const [c] = await tx<{ telepon: string; masuk_pada: number | null; berhenti: boolean }[]>`SELECT telepon, masuk_pada, berhenti FROM crm_wa_chat WHERE id = ${chatId} FOR UPDATE`;
    if (!c) throw new PenggunaError("Chat tidak ditemukan.");
    const [sudah] = await tx`SELECT 1 FROM crm_wa_pesan WHERE kunci = ${kunci}`;
    if (sudah) return null;
    if (c.berhenti) throw new PenggunaError(jelaskan("recipient_unsubscribed"));
    if (!jendelaBuka(c.masuk_pada, kini)) throw new PenggunaError(jelaskan("official_template_only"));
    await tx`UPDATE crm_wa_chat SET terakhir_pada = ${kini}, terakhir_teks = ${teks.slice(0, 200)}, terakhir_masuk = false, belum = 0 WHERE id = ${chatId}`;
    const [p] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_pesan(chat_id, masuk, kunci, teks, status, admin_id, pada) VALUES (${chatId}, false, ${kunci}, ${teks}, 'mengirim', ${admin.id}, ${kini}) RETURNING id`;
    return { telepon: c.telepon, id: p.id };
  });
  if (!catat) return;
  const waId = await kirimDanCatat(k, catat.id, kunci, { from: k.akun, to: catat.telepon, type: "text", text: { body: teks }, max_charge_idr: MAKS_BIAYA_BALASAN });
  await ambilAlih(catat.telepon, waId ?? `crm:${catat.id}`, teks);
}

/** Staf membalas (Inbox, HP, atau dasbor SendWia): sama dengan pemilik membalas dari HP, AI diam dulu di chat itu. */
async function ambilAlih(telepon: string, waId: string, isi: string): Promise<void> {
  if (!m.nomor) return;
  const alamat = `${telepon}@s.whatsapp.net`;
  await kabariDariLuar({ jenis: "pesan", sesi: m.nomor.sesi, id: waId, chat: alamat, alamat, dariSaya: true, teks: isi, lampiran: !isi, waktu: sekarang(), telepon }).catch((e) =>
    console.warn("[crm-wa] ambil alih chat gagal:", e instanceof Error ? e.message : e),
  );
}

// ---------- Jawaban AI (jalur luar wa.ts) ----------

const tujuan = (alamat: string): string => {
  const d = alamat.endsWith("@lid") || alamat.endsWith("@g.us") ? null : teleponSah(digitWa(alamat));
  if (!d) throw new WaError("Nomor tujuan tidak valid.", "Invalid recipient number.");
  return d;
};

async function kirimAi(alamat: string, jenis: "text" | "image" | "video" | "document", isi: string, badan: Record<string, unknown>, padaId?: (id: string) => void): Promise<string> {
  const k = await wajibKred();
  const telepon = tujuan(alamat);
  const kini = sekarang();
  const sql = await db();
  const [c] = await sql<{ id: number; masuk_pada: number | null; berhenti: boolean }[]>`SELECT id, masuk_pada, berhenti FROM crm_wa_chat WHERE telepon = ${telepon}`;
  if (!c || c.berhenti || !jendelaBuka(c.masuk_pada, kini)) throw new WaError("Di luar jendela 24 jam atau pelanggan meminta berhenti.", "Outside the 24-hour window or the customer opted out.");
  const kunci = randomBytes(16).toString("hex");
  const p = await transaksi(async (tx) => {
    // Chat tidak ditandai "sudah dibaca": staf tetap melihat pesan mana yang belum ia lihat.
    await tx`UPDATE crm_wa_chat SET terakhir_pada = ${kini}, terakhir_teks = ${ringkas(jenis, isi)}, terakhir_masuk = false WHERE id = ${c.id}`;
    const [x] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_pesan(chat_id, masuk, kunci, jenis, teks, media_url, status, otomatis, pada)
      VALUES (${c.id}, false, ${kunci}, ${jenis}, ${isi}, ${mediaSah((badan[jenis] as { link?: string } | undefined)?.link)}, 'mengirim', true, ${kini}) RETURNING id`;
    return x;
  });
  const waId = await kirimDanCatat(k, p.id, kunci, { from: k.akun, to: telepon, type: jenis, ...badan, max_charge_idr: MAKS_BIAYA_BALASAN });
  if (!waId) throw new WaError("SendWia tidak mengembalikan id pesan.", "SendWia returned no message id.");
  padaId?.(waId);
  return waId;
}

async function unggah(data: Buffer, mime: string, nama: string): Promise<string> {
  const k = await wajibKred();
  const f = new FormData();
  f.append("file", new Blob([new Uint8Array(data)], { type: mime }), nama);
  const r = await sendwia<{ data?: { url?: string } }>(k.apiKey, "POST", "/media", f);
  if (!r.data?.url) throw new WaError("SendWia tidak mengembalikan alamat berkas.", "SendWia returned no file URL.");
  return r.data.url;
}
const media = async (alamat: string, jenis: "image" | "video" | "document", data: Buffer, mime: string, nama: string, caption: string, padaId?: (id: string) => void) =>
  kirimAi(alamat, jenis, caption, { [jenis]: { link: await unggah(data, mime, nama), ...(caption ? { caption } : {}) } }, padaId);

const jalurSendwia: JalurLuar = {
  punya: (nama) => !!m.nomor && m.nomor.sesi === nama,
  info: () => ({ status: "WORKING", waId: m.nomor?.wa ?? null, nama: m.nomor?.nama ?? null, alasan: null }),
  kesehatan: () => ({ stabilMs: 24 * 3600_000, bahaya: null }),
  kirimTeks: (_n, alamat, isi, padaId, kutipId) => kirimAi(alamat, "text", isi, { text: { body: isi }, ...(kutipId ? { context: { message_id: kutipId } } : {}) }, padaId),
  kirimGambar: (_n, alamat, data, mime, caption, padaId) => media(alamat, "image", data, mime, `foto.${mime.split("/")[1] || "jpg"}`, caption, padaId),
  kirimVideo: (_n, alamat, data, mime, caption, padaId) => media(alamat, "video", data, mime, "video.mp4", caption, padaId),
  // SendWia memakai caption dokumen sebagai nama berkas.
  kirimDokumen: (_n, alamat, data, mime, nama, caption, padaId) => media(alamat, "document", data, mime, nama, caption || nama, padaId),
  kirimTemplat: () => Promise.reject(new WaError("Template nomor ini hanya dikirim dari CRM.", "Templates for this number are sent from the CRM only.")),
  tandaiDibaca: () => Promise.resolve(),
  lepas: () => putuskan(),
};
pasangJalurLuar(jalurSendwia, "sendwia");

/** Siapa yang sedang membalas, untuk AI (10 menit di memori). */
const UMUR_KONTEKS_MS = 600_000;
async function konteksBalasan(telepon: string): Promise<string | null> {
  const sql = await db();
  const [c] = await sql<{ user_id: number | null }[]>`SELECT user_id FROM crm_wa_chat WHERE telepon = ${telepon}`;
  if (!c?.user_id) return null;
  const wadah = (m.konteks ??= new Map());
  const ada = wadah.get(c.user_id);
  if (ada && Date.now() - ada.pada < UMUR_KONTEKS_MS) return ada.teks;
  const { konteksAkun } = await import("./followup");
  const k = await konteksAkun(c.user_id);
  const isi = k ? `[Konteks CS] ${k} Ia membalas pesan yang kita kirim dari nomor WhatsApp resmi ini.` : null;
  if (wadah.size > 300) wadah.clear();
  wadah.set(c.user_id, { pada: Date.now(), teks: isi });
  return isi;
}

/** Dipanggil sekali saat server mulai (instrumentation.ts), sesudah jembatan dimuat. */
export async function mulaiCrmWa(): Promise<void> {
  const { pasangKaitResmi } = await import("./bridge");
  pasangKaitResmi({ nomor: () => (m.nomor ? { id: m.nomor.id, wa: m.nomor.wa } : null), konteks: konteksBalasan });
  await muatCrmWa();
}

export async function tandaiDibaca(chatId: number): Promise<void> {
  const sql = await db();
  const r = await sql`UPDATE crm_wa_chat SET belum = 0 WHERE id = ${chatId} AND belum > 0`;
  if (r.count) berubah();
}

export async function jumlahBelumInbox(): Promise<number> {
  const sql = await db();
  const [r] = await sql<{ n: number }[]>`SELECT COUNT(*)::int AS n FROM crm_wa_chat WHERE belum > 0`;
  return r.n;
}

const MAKS_CHAT = 100;
const MAKS_PESAN = 100;

export async function dataInbox(chatId: number | null): Promise<DataInbox> {
  // Versi dibaca sebelum query: perubahan di tengah jalan membuat polling berikutnya mengambil lagi.
  const versi = versiInbox();
  const sql = await db();
  const kolom = sql`id, telepon, COALESCE(nama, '') AS nama, user_id AS "userId", terakhir_pada AS "terakhirPada", terakhir_teks AS "terakhirTeks",
                    terakhir_masuk AS "terakhirMasuk", masuk_pada AS "masukPada", belum, berhenti, stop_pada IS NOT NULL AS "janganSapa"`;
  const [chat, satu, pesan] = await Promise.all([
    sql<ChatCrm[]>`SELECT ${kolom} FROM crm_wa_chat WHERE terakhir_pada > 0 ORDER BY terakhir_pada DESC, id DESC LIMIT ${MAKS_CHAT}`,
    chatId ? sql<ChatCrm[]>`SELECT ${kolom} FROM crm_wa_chat WHERE id = ${chatId}` : [],
    chatId
      ? sql<PesanCrm[]>`
          SELECT p.id, p.masuk, p.jenis, p.teks, p.media_url AS "mediaUrl", p.status, p.galat, p.biaya, p.otomatis, a.nama AS oleh, p.pada
            FROM crm_wa_pesan p LEFT JOIN users a ON a.id = p.admin_id
           WHERE p.chat_id = ${chatId} ORDER BY p.id DESC LIMIT ${MAKS_PESAN}`
      : null,
  ]);
  const buka = satu[0] ?? null;
  return { versi, kini: sekarang(), chat: [...chat], buka, pesan: buka && pesan ? [...pesan].reverse() : null };
}

// ---------- Webhook ----------

const teks = (v: unknown, maks: number): string => (typeof v === "string" ? v.replace(/\u0000/g, "").slice(0, maks) : "");
const sama = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
/** Hanya berkas di penyimpanan SendWia (dibuka staf dari Inbox). */
const mediaSah = (v: unknown): string | null => {
  if (typeof v !== "string" || v.length > 1000) return null;
  try {
    const u = new URL(v);
    return u.protocol === "https:" && (u.hostname === "sendwia.com" || u.hostname.endsWith(".sendwia.com")) ? u.href : null;
  } catch {
    return null;
  }
};
const LABEL_JENIS: Record<string, string> = { image: "Foto", video: "Video", document: "Dokumen", audio: "Pesan suara", location: "Lokasi", sticker: "Stiker", contacts: "Kontak" };
const ringkas = (jenis: string, isi: string): string => (isi || LABEL_JENIS[jenis] || "Pesan").slice(0, 200);

export async function terimaWebhookCrm(kunci: string, body: string, tanda: string | null): Promise<number> {
  const k = await kred();
  if (!k || !sama(kunci, k.webhookKunci)) return 404;
  if (!tandaSahSendwia(body, tanda, k.webhookRahasia)) return 401;
  let ev: { type?: string; data?: Record<string, unknown> };
  try {
    ev = JSON.parse(body);
  } catch {
    return 400;
  }
  const d = ev?.data;
  // Akun SendWia yang sama bisa punya nomor lain (Unofficial): hanya nomor CRM yang diproses.
  if (!d || typeof d !== "object" || (d.account_id !== undefined && d.account_id !== k.akun)) return 200;
  switch (ev.type) {
    case "message.received":
      await pesanMasuk(d);
      break;
    case "message.status":
    case "message.failed":
      await statusPesan(d, ev.type === "message.failed" ? "gagal" : statusDariSendwia(d.status));
      break;
    case "message.sent_from_phone":
    case "message.sent_by_agent":
      await pesanKeluarLuar(d);
      break;
    case "contact.opted_out":
    case "contact.opted_in": {
      const tel = teleponSah(teks(d.phone, 40));
      if (tel) {
        const sql = await db();
        const stop = ev.type === "contact.opted_out";
        await sql`UPDATE crm_wa_chat SET berhenti = ${stop}, stop_pada = ${stop ? sekarang() : null} WHERE telepon = ${tel}`;
        berubah();
      }
      break;
    }
  }
  return 200;
}

async function pesanMasuk(d: Record<string, unknown>): Promise<void> {
  const tel = teleponSah(teks(d.from, 40));
  const waId = teks(d.message_id, 300);
  if (!tel || !waId || d.chat_type === "group") return;
  const jenis = teks(d.type, 20) || "text";
  const isi = teks(d.text, 8000);
  const nama = teks(d.contact_name, 100) || null;
  const kini = sekarang();
  const diterima = Math.floor(Date.parse(teks(d.received_at, 40)) / 1000);
  // Waktu asli (webhook bisa terlambat berjam-jam): jendela 24 jam dihitung dari sini, tidak pernah dari masa depan.
  const pada = Number.isFinite(diterima) && diterima > 0 ? Math.min(diterima, kini) : kini;
  // "stop" persis: SendWia ikut memblokirnya, jadi AI tidak menjawab. Penolakan lain: tidak disapa lagi, AI tetap menjawab.
  const berhenti = /^\W*(stop|berhenti|unsubscribe)\W*$/i.test(isi);
  const tolak = berhenti || (isi.length <= 200 && (POLA_STOP.test(isi) || POLA_STOP_PENDEK.test(isi)));
  const mediaUrl = mediaSah(d.media_url);
  const hasil = await transaksi(async (tx) => {
    const [c] = await tx<{ id: number; nama: string | null }[]>`
      INSERT INTO crm_wa_chat(telepon, nama, user_id, terakhir_pada)
      SELECT ${tel}::text, COALESCE(NULLIF(a.nama, ''), ${nama}::text), a.id, 0
        FROM (SELECT 1) satu
        LEFT JOIN LATERAL (
          (SELECT u.id, u.nama, 0 AS urut FROM users u WHERE u.telepon = ${tel} ORDER BY u.telepon_pada DESC LIMIT 1)
          UNION ALL
          (SELECT u.id, u.nama, 1 FROM numbers n JOIN users u ON u.id = n.user_id
            WHERE n.wa_id = ${tel} OR n.teruskan_ke = ${tel} ORDER BY n.id LIMIT 1)
          ORDER BY urut LIMIT 1
        ) a ON true
      ON CONFLICT (telepon) DO UPDATE SET nama = COALESCE(crm_wa_chat.nama, EXCLUDED.nama)
      RETURNING id, nama`;
    const [p] = await tx`
      INSERT INTO crm_wa_pesan(chat_id, masuk, wa_id, jenis, teks, media_url, status, pada)
      VALUES (${c.id}, true, ${waId}, ${jenis}, ${isi}, ${mediaUrl}, 'terima', ${pada})
      ON CONFLICT (wa_id) DO NOTHING RETURNING id`;
    if (!p) return null;
    await tx`
      UPDATE crm_wa_chat SET belum = belum + 1, berhenti = berhenti OR ${berhenti}, stop_pada = CASE WHEN ${tolak} THEN COALESCE(stop_pada, ${kini}::bigint) ELSE stop_pada END, masuk_pada = GREATEST(COALESCE(masuk_pada, 0), ${pada}::bigint),
             terakhir_teks = CASE WHEN terakhir_pada <= ${pada}::bigint THEN ${ringkas(jenis, isi)} ELSE terakhir_teks END,
             terakhir_masuk = CASE WHEN terakhir_pada <= ${pada}::bigint THEN true ELSE terakhir_masuk END,
             terakhir_pada = GREATEST(terakhir_pada, ${pada}::bigint)
       WHERE id = ${c.id}`;
    return { id: c.id, nama: c.nama ?? `+${tel}` };
  });
  if (!hasil) return;
  berubah();
  // Balasan atas follow-up: rangkaiannya berhenti sekarang juga, sebelum penjadwal sempat mengirim pesan berikutnya.
  await import("./followup").then((f) => f.balasanResmi(tel, tolak)).catch((e) => console.error("[crm-wa] follow-up tidak terhenti:", e instanceof Error ? e.message : e));
  if (m.nomor && !berhenti) {
    const alamat = `${tel}@s.whatsapp.net`;
    const mime = teks(d.media_mime, 100).split(";")[0].trim();
    const sesi = m.nomor.sesi;
    // Di latar & berurutan: SendWia mendapat 200 begitu pesannya tersimpan, tanpa menunggu jembatan.
    m.rantai = (m.rantai ?? Promise.resolve())
      .then(async () => {
        if (tolak && (await modePindah())) return; // yang menolak tidak dikirimi ajakan pindah ke nomor CS
        if (await pindahkanKeCs(hasil.id, alamat, isi, pada)) return;
        await kabariDariLuar({
          jenis: "pesan",
          sesi,
          id: waId,
          chat: alamat,
          alamat,
          dariSaya: false,
          teks: isi,
          lampiran: jenis !== "text" && jenis !== "interactive",
          waktu: pada,
          telepon: tel,
          namaPengirim: nama,
          kutip: { key: { id: waId, remoteJid: alamat, fromMe: false } } as never,
          media: jenis === "text" || jenis === "interactive" || jenis === "image" || jenis === "audio" ? null : (LABEL_JENIS[jenis] ?? jenis).toLowerCase(),
          foto: jenis === "image" && mediaUrl ? () => unduhFoto(mediaUrl, mime) : null,
          suara: jenis === "audio" && mediaUrl ? () => unduhSuara(mediaUrl, mime) : null,
        });
      })
      .catch((e) => console.error("[crm-wa] pesan masuk gagal diteruskan ke AI:", e instanceof Error ? e.message : e));
  }
  // Satu notifikasi per chat per jam supaya obrolan panjang tidak membanjiri lonceng.
  void kirimNotifAdmin({
    jenis: "admin_crm",
    judul: { id: `Balasan CRM dari ${hasil.nama}`, en: `CRM reply from ${hasil.nama}` },
    isi: { id: ringkas(jenis, isi), en: ringkas(jenis, isi) },
    tautan: `/admin/crm/inbox?chat=${hasil.id}`,
    kunci: `crm-wa-${hasil.id}-${Math.floor(kini / 3600)}`,
  });
}

/**
 * Balasan pelanggan: satu pesan berisi tautan ke nomor CS (paling sering sekali per 24 jam), selanjutnya dilayani di sana.
 * Teks tautannya sudah berisi pertanyaan pelanggan + kode akun, jadi nomor CS langsung tahu siapa dan apa yang ditanyakan.
 * true = pesan ini selesai di sini (AI di nomor resmi tidak menjawab). Staf yang sedang memegang chatnya tidak disela.
 */
async function pindahkanKeCs(chatId: number, alamat: string, isi: string, pada: number): Promise<boolean> {
  if (!(await modePindah())) return false;
  const n = m.nomor ? await nomorById(m.nomor.id) : undefined;
  const cs = n?.otak_dari ? await nomorById(n.otak_dari) : undefined;
  // Pesan yang tiba terlambat atau belum ada nomor CS: tetap tercatat di Inbox untuk staf.
  if (!n || !cs?.wa_id || sekarang() - pada > 600) return true;
  const sql = await db();
  const [c] = await sql<{ user_id: number | null; lewati: boolean }[]>`
    SELECT c.user_id, EXISTS (
             SELECT 1 FROM crm_wa_pesan p WHERE p.chat_id = c.id AND NOT p.masuk AND p.status <> 'gagal'
                AND ((p.admin_id IS NOT NULL AND p.jenis <> 'template' AND p.pada > ${sekarang() - n.jeda_detik}) OR (p.pada > ${sekarang() - 86400} AND p.teks LIKE ${`%wa.me/${cs.wa_id}%`}))) AS lewati
      FROM crm_wa_chat c WHERE c.id = ${chatId}`;
  if (!c || c.lewati) return true;
  const { kodeAkun } = await import("./followup");
  const tanya = isi.replace(/\s+/g, " ").trim().slice(0, 160) || "Halo, saya mau lanjut ngobrol.";
  const tautan = `https://wa.me/${cs.wa_id}?text=${encodeURIComponent(c.user_id ? `${tanya} (Kode akun: ${kodeAkun(c.user_id)})` : tanya)}`;
  await kirimAi(alamat, "text", pesanPindah(tautan), { text: { body: pesanPindah(tautan) } }).catch((e) => console.warn("[crm-wa] pemindahan ke nomor CS gagal:", e instanceof Error ? e.message : e));
  return true;
}

/** Berkas dari penyimpanan SendWia (alamatnya sudah lolos mediaSah), dengan batas ukuran. */
async function unduh(url: string, maks: number): Promise<Buffer | null> {
  try {
    const r = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!r.ok || Number(r.headers.get("content-length") ?? 0) > maks) return null;
    const data = Buffer.from(await r.arrayBuffer());
    return data.length <= maks ? data : null;
  } catch {
    return null;
  }
}
async function unduhFoto(url: string, mime: string): Promise<Foto | null> {
  if (!(MIME_FOTO as readonly string[]).includes(mime)) return null;
  const data = await unduh(url, MAKS_FOTO_BYTE);
  return data ? { mime: mime as Foto["mime"], data: data.toString("base64") } : null;
}
async function unduhSuara(url: string, mime: string): Promise<Audio | null> {
  const data = await unduh(url, MAKS_SUARA.byte);
  return data ? { data, mime: mime || "audio/ogg", detik: 0 } : null;
}

async function statusPesan(d: Record<string, unknown>, status: StatusPesanCrm | null): Promise<void> {
  const waId = teks(d.message_id, 300);
  if (!waId || !status) return;
  const e = d.error as { message?: unknown } | null | undefined;
  const galat = status === "gagal" ? teks(e?.message, 300) || "Pesan gagal terkirim." : null;
  const sql = await db();
  const [p] = await sql<{ id: number; status: string }[]>`SELECT id, status FROM crm_wa_pesan WHERE wa_id = ${waId}`;
  if (!p) {
    // Webhook mendahului jawaban kirim: ditahan di memori sampai id-nya tersimpan.
    const lama = m.statusDini.get(waId);
    if (!lama || statusNaik(lama.status, status)) m.statusDini.set(waId, { status, galat });
    if (m.statusDini.size > 500) m.statusDini.delete(m.statusDini.keys().next().value!);
    return;
  }
  if (!statusNaik(p.status, status)) return;
  await sql`UPDATE crm_wa_pesan SET status = ${status}, galat = ${galat} WHERE id = ${p.id} AND status = ${p.status}`;
  berubah();
  if (m.nomor) ackDariLuar(m.nomor.sesi, waId, ACK[status]);
}

/** Chat yang diketik staf di HP atau dasbor SendWia: dicatat supaya riwayat di CRM lengkap. */
async function pesanKeluarLuar(d: Record<string, unknown>): Promise<void> {
  const tel = teleponSah(teks(d.to, 40));
  const id = teks(d.message_id, 300) || (d.id ? `sw:${teks(String(d.id), 100)}` : "");
  if (!tel || !id) return;
  const jenis = teks(d.type, 20) || "text";
  const isi = teks(d.text, 8000);
  const kini = sekarang();
  const masuk = await transaksi(async (tx) => {
    const [c] = await tx<{ id: number }[]>`
      INSERT INTO crm_wa_chat(telepon, nama, terakhir_pada) VALUES (${tel}, ${teks(d.contact_name, 100) || null}, 0)
      ON CONFLICT (telepon) DO UPDATE SET telepon = EXCLUDED.telepon RETURNING id`;
    const [p] = await tx`
      INSERT INTO crm_wa_pesan(chat_id, masuk, wa_id, jenis, teks, media_url, status, pada)
      VALUES (${c.id}, false, ${id}, ${jenis}, ${isi}, ${mediaSah(d.media_url)}, 'terkirim', ${kini})
      ON CONFLICT (wa_id) DO NOTHING RETURNING id`;
    if (p) await tx`UPDATE crm_wa_chat SET terakhir_pada = ${kini}, terakhir_teks = ${ringkas(jenis, isi)}, terakhir_masuk = false, belum = 0 WHERE id = ${c.id}`;
    return !!p;
  });
  if (!masuk) return;
  berubah();
  await ambilAlih(tel, id, isi);
}

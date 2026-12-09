import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { db, getSetting, sekarang, setSetting } from "./db";
import { katalogPintarNomor } from "./katalog-pintar";
import { MEREK } from "./merek";

/**
 * Notifikasi prospek ke Telegram (Katalog Pintar). Satu bot Telegram milik ChatGerCep (TELEGRAM_BOT_TOKEN +
 * TELEGRAM_BOT_USERNAME di .env), terpisah total dari WhatsApp: tidak ada risiko nomor WA pengguna diblokir.
 *
 * Menyambung: dasbor membuat kode sekali pakai (15 menit) → pengguna membuka t.me/<bot>?start=<kode> dan menekan
 * Start → webhook (/api/telegram/webhook) menautkan chat Telegram itu ke akun. /stop di Telegram memutuskannya.
 */

const KODE_BERLAKU_DTK = 15 * 60;
/** Batas notifikasi per akun per hari (pengaman bila ada lonjakan chat). */
const MAKS_PER_HARI = 300;

const token = (): string => (process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
const namaBot = (): string => (process.env.TELEGRAM_BOT_USERNAME ?? "").trim().replace(/^@/, "");
const asal = (): string => (process.env.APP_URL || "https://chatgercep.com").replace(/\/+$/, "");

/** Bot Telegram sudah dikonfigurasi di server ini. */
export const telegramSiap = (): boolean => !!token() && !!namaBot();

/** Token rahasia webhook (header X-Telegram-Bot-Api-Secret-Token): turunan token bot, tidak perlu env tambahan. */
export const rahasiaWebhook = (): string => createHash("sha256").update(`cg-tg:${token()}`).digest("hex").slice(0, 48);

async function api<T = unknown>(metode: string, isi: Record<string, unknown>): Promise<T | null> {
  if (!token()) return null;
  try {
    const r = await fetch(`https://api.telegram.org/bot${token()}/${metode}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(isi),
      signal: AbortSignal.timeout(10_000),
    });
    const j = (await r.json().catch(() => null)) as { ok?: boolean; result?: T; description?: string } | null;
    if (!j?.ok) {
      console.warn(`[telegram] ${metode} gagal: ${j?.description ?? r.status}`);
      return null;
    }
    return j.result ?? null;
  } catch (e) {
    console.warn(`[telegram] ${metode} gagal: ${e instanceof Error ? e.message : e}`);
    return null;
  }
}

const html = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function kirimTelegram(chatId: number, teks: string): Promise<boolean> {
  return !!(await api("sendMessage", { chat_id: chatId, text: teks, parse_mode: "HTML", link_preview_options: { is_disabled: true } }));
}

let webhookTerdaftar = false;

/** Daftarkan webhook bot ke server ini (sekali per proses; dipanggil saat app menyala bila bot dikonfigurasi). */
export async function daftarkanWebhook(): Promise<void> {
  if (webhookTerdaftar || !telegramSiap() || !asal().startsWith("https://")) return;
  const ok = await api("setWebhook", { url: `${asal()}/api/telegram/webhook`, secret_token: rahasiaWebhook(), allowed_updates: ["message"], drop_pending_updates: false });
  webhookTerdaftar = ok !== null;
  if (webhookTerdaftar) console.info("[telegram] webhook terdaftar");
}

export interface StatusTelegram {
  siap: boolean;
  tersambung: boolean;
  nama: string | null;
  /** 0 mati, 1 hangat & panas, 2 panas saja. */
  notif: 0 | 1 | 2;
}

export async function statusTelegram(userId: number): Promise<StatusTelegram> {
  const sql = await db();
  const [u] = await sql<{ tg_chat_id: number | null; tg_nama: string | null; notif_prospek: 0 | 1 | 2 }[]>`
    SELECT tg_chat_id, tg_nama, notif_prospek FROM users WHERE id = ${userId}`;
  return { siap: telegramSiap(), tersambung: !!u?.tg_chat_id, nama: u?.tg_nama ?? null, notif: u?.notif_prospek ?? 1 };
}

/** Tautan menyambung sekali pakai (berlaku 15 menit). */
export async function tautanSambung(userId: number): Promise<string> {
  const kode = randomBytes(12).toString("base64url");
  const sql = await db();
  await sql`UPDATE users SET tg_kode = ${kode}, tg_kode_sampai = ${sekarang() + KODE_BERLAKU_DTK} WHERE id = ${userId}`;
  return `https://t.me/${namaBot()}?start=${kode}`;
}

export async function putuskanTelegram(userId: number): Promise<void> {
  const sql = await db();
  const [u] = await sql<{ tg_chat_id: number | null }[]>`SELECT tg_chat_id FROM users WHERE id = ${userId}`;
  await sql`UPDATE users SET tg_chat_id = NULL, tg_nama = NULL, tg_kode = NULL WHERE id = ${userId}`;
  if (u?.tg_chat_id) void kirimTelegram(u.tg_chat_id, `Notifikasi prospek ${html(MEREK)} untuk akun ini sudah diputuskan dari dasbor.`);
}

export async function aturNotifProspek(userId: number, notif: 0 | 1 | 2): Promise<void> {
  const sql = await db();
  await sql`UPDATE users SET notif_prospek = ${notif} WHERE id = ${userId}`;
}

interface UpdateTelegram {
  message?: { chat?: { id?: number; type?: string }; from?: { first_name?: string; last_name?: string; username?: string }; text?: string };
}

// ---------- Laporan pembelian untuk pemilik (satu akun Telegram saja) ----------

/**
 * Laporan setiap pembelian (paket lunas lewat gateway, paket dicatat admin, klaim voucher) dikirim HANYA ke satu akun
 * Telegram pemilik: username di TELEGRAM_LAPORAN_USERNAME (bawaan kuncistang7). Bot tidak bisa memulai chat lewat
 * username, jadi chat_id-nya ditangkap saat akun itu mengirim pesan apa pun ke bot (mis. /start) dan disimpan di
 * pengaturan. Username Telegram unik, jadi akun lain tidak bisa mengambil alih tujuan laporan.
 */
const KUNCI_LAPORAN = "tg_laporan_chat_id";
const usernameLaporan = (): string => (process.env.TELEGRAM_LAPORAN_USERNAME ?? "kuncistang7").trim().replace(/^@/, "").toLowerCase();
/** Nominal di bawah ini dianggap transaksi uji/internal. */
const MIN_LAPOR = 1000;
let chatLaporanMemo:{ id: number | null; sampai: number } | null = null;

async function chatLaporan(): Promise<number | null> {
  if (chatLaporanMemo && chatLaporanMemo.sampai > Date.now()) return chatLaporanMemo.id;
  const v = Number(await getSetting(KUNCI_LAPORAN));
  const id = Number.isSafeInteger(v) && v !== 0 ? v : null;
  chatLaporanMemo = { id, sampai: Date.now() + 5 * 60_000 };
  return id;
}

export interface InfoPembelian {
  jenis: "gateway" | "admin" | "voucher";
  email: string;
  namaPaket: string;
  jumlah: number;
  orderId: string;
  sampai: number | null;
  /** Rincian tambahan (kode voucher, kuota, metode bayar). */
  rincian?: string[];
}

/** Kirim laporan pembelian ke Telegram pemilik. Tidak pernah melempar galat (dipanggil sesudah transaksi selesai). */
export async function laporPembelian(p: InfoPembelian): Promise<void> {
  try {
    // Transaksi uji/internal (Rp0 kompensasi, Rp1–Rp999 tes gateway) tidak dilaporkan.
    if (!token() || p.jumlah < MIN_LAPOR) return;
    const chatId = await chatLaporan();
    if (!chatId) return;
    const rp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
    const tgl = (d: number) => new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(d * 1000));
    const judul = { gateway: "💰 <b>LANGGANAN BARU (lunas)</b>", admin: "🧾 <b>Paket dicatat admin</b>", voucher: "🎟 <b>VOUCHER DIKLAIM</b>" }[p.jenis];
    const baris = [
      judul,
      "",
      `<b>Akun:</b> ${html(p.email)}`,
      `<b>Paket:</b> ${html(p.namaPaket)}`,
      `<b>Nominal:</b> ${rp(p.jumlah)}`,
      ...(p.rincian ?? []).map(html),
      p.sampai ? `<b>Aktif sampai:</b> ${tgl(p.sampai)} WIB` : null,
      `<b>ID:</b> <code>${html(p.orderId)}</code>`,
      `<b>Waktu:</b> ${tgl(sekarang())} WIB`,
      "",
      `<a href="${html(asal())}/admin/transaksi/${encodeURIComponent(p.orderId)}">Lihat di admin</a>`,
    ].filter((x): x is string => x !== null);
    await kirimTelegram(chatId, baris.join("\n"));
  } catch (e) {
    console.warn("[telegram] laporan pembelian:", e instanceof Error ? e.message : e);
  }
}

/** Pesan dari pengguna ke bot (lewat webhook): /start <kode> menautkan, /stop memutuskan. */
export async function tanganiUpdate(u: UpdateTelegram): Promise<void> {
  const m = u.message;
  const chatId = m?.chat?.id;
  if (!m || !chatId || m.chat?.type !== "private") return;
  const teks = (m.text ?? "").trim();
  // Pemilik: tangkap chat_id-nya untuk laporan pembelian (pesan apa pun dari username itu).
  if (usernameLaporan() && (m.from?.username ?? "").toLowerCase() === usernameLaporan()) {
    if ((await chatLaporan()) !== chatId) {
      await setSetting(KUNCI_LAPORAN, String(chatId));
      chatLaporanMemo = { id: chatId, sampai: Date.now() + 5 * 60_000 };
      await kirimTelegram(chatId, `✅ <b>Laporan pembelian ${html(MEREK)} aktif</b>\nSetiap langganan lunas dan klaim voucher akan dilaporkan ke chat ini.`);
      if (/^\/start\s*$/.test(teks) || /^\/laporan\b/.test(teks)) return;
    } else if (/^\/laporan\b/.test(teks)) {
      await kirimTelegram(chatId, "Laporan pembelian sudah aktif di chat ini.");
      return;
    }
  }
  const sql = await db();
  const mulai = /^\/start(?:@\w+)?\s+([A-Za-z0-9_-]{8,40})$/.exec(teks);
  if (mulai) {
    const nama = [m.from?.first_name, m.from?.last_name].filter(Boolean).join(" ").slice(0, 80) || (m.from?.username ? `@${m.from.username}` : "Telegram");
    const [r] = await sql<{ email: string }[]>`
      UPDATE users SET tg_chat_id = ${chatId}, tg_nama = ${nama}, tg_kode = NULL, tg_kode_sampai = NULL
       WHERE tg_kode = ${mulai[1]} AND tg_kode_sampai >= ${sekarang()} RETURNING email`;
    if (!r) {
      await kirimTelegram(chatId, "Kode penyambung tidak berlaku atau sudah kedaluwarsa. Buka dasbor lalu tekan <b>Sambungkan Telegram</b> lagi.");
      return;
    }
    await kirimTelegram(
      chatId,
      `✅ <b>Tersambung ke ${html(MEREK)}</b>\nAkun: ${html(samarkanEmail(r.email))}\n\nMulai sekarang laporan prospek hangat & panas dari WhatsApp kamu dikirim ke sini, supaya bisa langsung di-follow up.\n\nKetik /stop untuk berhenti.`,
    );
    return;
  }
  if (/^\/stop\b/.test(teks)) {
    const r = await sql`UPDATE users SET tg_chat_id = NULL, tg_nama = NULL WHERE tg_chat_id = ${chatId} RETURNING id`;
    await kirimTelegram(chatId, r.length ? "Notifikasi prospek dihentikan. Sambungkan lagi kapan saja dari dasbor." : "Chat ini belum tersambung ke akun mana pun.");
    return;
  }
  await kirimTelegram(chatId, `Bot ini mengirim laporan prospek dari ${html(MEREK)}. Untuk menyambungkan akun, buka dasbor › nomor › tab <b>Katalog</b> › <b>Sambungkan Telegram</b>.`);
}

function samarkanEmail(e: string): string {
  const [n, d] = e.split("@");
  return d ? `${n.slice(0, 2)}${"•".repeat(Math.max(1, Math.min(6, n.length - 2)))}@${d}` : e;
}

const kirimHariIni = new Map<number, { hari: number; n: number }>();

function bolehKirim(userId: number): boolean {
  const hari = Math.floor(Date.now() / 86_400_000);
  const c = kirimHariIni.get(userId);
  if (!c || c.hari !== hari) {
    kirimHariIni.set(userId, { hari, n: 1 });
    return true;
  }
  if (c.n >= MAKS_PER_HARI) return false;
  c.n += 1;
  return true;
}

const LABEL_PERAN = ["👤 Pelanggan", "🤖 AI", "🧑 Admin"];

/**
 * Laporan prospek saat tingkat minat sebuah chat NAIK (bridge.ts). Sekali per chat per tingkat (percakapan.notif_minat,
 * diperbarui atomik), hanya untuk nomor Katalog Pintar yang Telegram pemiliknya tersambung dan memilih tingkat ini. Isinya
 * dari database (tanpa panggilan AI tambahan): siapa, dari iklan apa, lewat nomor mana, dan potongan chat terakhir.
 */
export async function laporProspek(d: { userId: number; numberId: number; kunci: string; tingkat: number }): Promise<void> {
  if (d.tingkat < 1 || !telegramSiap()) return;
  if (!(await katalogPintarNomor(d.numberId))) return;
  const sql = await db();
  const [u] = await sql<{ tg_chat_id: number | null; notif_prospek: number }[]>`SELECT tg_chat_id, notif_prospek FROM users WHERE id = ${d.userId}`;
  if (!u?.tg_chat_id || u.notif_prospek === 0 || (u.notif_prospek === 2 && d.tingkat < 2)) return;
  const [p] = await sql<{ id: number; nama: string | null; telepon: string | null; iklan: { judul: string | null; url: string | null } | null; label: string | null; wa_id: string | null }[]>`
    UPDATE percakapan p SET notif_minat = ${d.tingkat}
      FROM numbers n
     WHERE p.kunci = ${d.kunci} AND n.id = p.number_id AND COALESCE(p.notif_minat, -1) < ${d.tingkat}
    RETURNING p.id, p.nama, p.telepon, p.iklan, n.label, n.wa_id`;
  if (!p || !bolehKirim(d.userId)) return;
  const pesan = await sql<{ peran: number; teks: string }[]>`
    SELECT peran, teks FROM pesan_chat WHERE percakapan_id = ${p.id} ORDER BY id DESC LIMIT 5`;
  const panas = d.tingkat >= 2;
  const potong = (t: string, n: number) => (t.length > n ? `${t.slice(0, n).trimEnd()}…` : t);
  const baris = [
    `${panas ? "🔥 <b>PROSPEK PANAS</b>" : "🌤 <b>Prospek hangat</b>"}`,
    "",
    `<b>Nama:</b> ${html(p.nama || "(tanpa nama)")}`,
    p.telepon ? `<b>Nomor:</b> +${html(p.telepon)}` : null,
    `<b>Sumber:</b> ${p.iklan ? `Iklan Meta${p.iklan.judul ? ` — ${html(potong(p.iklan.judul, 80))}` : ""}` : "Chat WhatsApp"}`,
    `<b>Masuk ke:</b> ${html(p.label || (p.wa_id ? `+${p.wa_id}` : "nomor WhatsApp"))}`,
    "",
    "<b>Chat terakhir:</b>",
    ...pesan.reverse().map((x) => `${LABEL_PERAN[x.peran] ?? "•"}: ${html(potong(x.teks.replace(/\s+/g, " "), 220))}`),
    "",
    panas ? "Saran: segera hubungi, pelanggan ini sudah siap membeli." : "Saran: follow up secara personal selagi minatnya masih hangat.",
    "",
    [p.telepon ? `<a href="https://wa.me/${html(p.telepon)}">Buka chat WhatsApp</a>` : "", `<a href="${html(asal())}/nomor/${d.numberId}#percakapan">Lihat di dasbor</a>`].filter(Boolean).join(" · "),
  ].filter((x): x is string => x !== null);
  await kirimTelegram(u.tg_chat_id, baris.join("\n"));
}

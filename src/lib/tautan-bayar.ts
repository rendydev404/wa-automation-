import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { db, sekarang } from "./db";
import { MEREK } from "./merek";

/**
 * Tautan bayar langsung (/b/{kode}) untuk follow-up: pemilik akun menekan tombol di WhatsApp/email, membayar tanpa
 * login, dan paketnya aktif di akunnya lewat webhook seperti biasa.
 *
 * Kode = akun + paket + hari dibuat + HMAC, tanpa baris database. Ia hanya membuka halaman bayar paket itu untuk akun
 * itu: tidak membuat sesi, tidak menampilkan email/nomor lengkap, dan tidak bisa dipakai melihat isi akun.
 */
export const UMUR_TAUTAN_HARI = 30;
const HARI = 86400;
const POLA = /^([0-9a-z]{1,7})-([0-9a-z]{1,7})-([0-9a-z]{1,5})-([A-Za-z0-9_-]{16})$/;

const tanda = (isi: string): string =>
  createHmac("sha256", process.env.AUTH_SECRET || MEREK).update(`tautan-bayar:${isi}`).digest("base64url").slice(0, 16);

export function kodeBayar(userId: number, paketId: number, kini = sekarang()): string {
  const isi = `${userId.toString(36)}-${paketId.toString(36)}-${Math.floor(kini / HARI).toString(36)}`;
  return `${isi}-${tanda(isi)}`;
}

export interface IsiKodeBayar {
  userId: number;
  paketId: number;
  /** Awal hari (UTC) kode dibuat: pembayaran sebelum ini bukan hasil tautan ini. */
  dibuat: number;
}

/** null = bentuk salah, tanda tangan tidak cocok, atau lewat UMUR_TAUTAN_HARI. */
export function uraiKodeBayar(kode: unknown, kini = sekarang()): IsiKodeBayar | null {
  const m = typeof kode === "string" ? POLA.exec(kode) : null;
  if (!m) return null;
  const benar = Buffer.from(tanda(`${m[1]}-${m[2]}-${m[3]}`));
  const diberi = Buffer.from(m[4]);
  if (benar.length !== diberi.length || !timingSafeEqual(benar, diberi)) return null;
  const dibuat = parseInt(m[3], 36) * HARI;
  if (dibuat > kini + HARI || kini - dibuat > (UMUR_TAUTAN_HARI + 1) * HARI) return null;
  return { userId: parseInt(m[1], 36), paketId: parseInt(m[2], 36), dibuat };
}

export const asalApp = (): string => (process.env.APP_URL || "https://chatgercep.com").trim().replace(/\/+$/, "");
export const urlBayar = (userId: number, paketId: number): string => `${asalApp()}/b/${kodeBayar(userId, paketId)}`;

export interface PembeliTautan extends IsiKodeBayar {
  user: { id: number; email: string; nama: string; telepon: string | null };
}

/** Akun di balik kode; null = kode tidak sah atau akunnya tidak aktif lagi. */
export async function pembeliTautan(kode: unknown): Promise<PembeliTautan | null> {
  const k = uraiKodeBayar(kode);
  if (!k) return null;
  const sql = await db();
  const [user] = await sql<PembeliTautan["user"][]>`SELECT id, email, nama, telepon FROM users WHERE id = ${k.userId} AND status = 'aktif'`;
  return user ? { ...k, user } : null;
}

/** "budi.santoso@gmail.com" -> "bu***@gmail.com". */
export function samarkanEmail(email: string): string {
  const [nama, domain] = email.split("@");
  return `${nama.slice(0, Math.min(2, Math.max(1, nama.length - 1)))}***@${domain ?? ""}`;
}

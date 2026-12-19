import "server-only";
import { createHmac, timingSafeEqual } from "node:crypto";
import { PenggunaError } from "./pengguna";

/**
 * Klien REST API v2 SendWia (https://app.sendwia.com/developer/docs). Hanya dipakai CRM internal (crm-wa.ts), tidak oleh
 * nomor pelanggan. SENDWIA_API_URL menimpa alamatnya untuk uji lokal.
 */
const dasar = (): string => (process.env.SENDWIA_API_URL || "https://api.sendwia.com").replace(/\/+$/, "");

/** Galat dari SendWia dengan pesan siap tampil. pasti = server menjawab menolak (pesan jelas tidak terkirim). */
export class GalatSendwia extends PenggunaError {
  kode: string;
  pasti: boolean;
  constructor(kode: string, pesan: string, pasti: boolean) {
    super(pesan);
    this.kode = kode;
    this.pasti = pasti;
  }
}

const PESAN: Record<string, string> = {
  insufficient_balance: "Saldo SendWia tidak cukup. Isi saldo dulu di dasbor SendWia.",
  official_payment_missing: "Nomor ini memakai mode Pembayaran Mandiri tanpa kartu di Meta. Ganti ke Sistem TopUp di SendWia.",
  device_disconnected: "Nomor resmi terputus di SendWia. Hubungkan ulang di dasbor SendWia.",
  template_not_found: "Template tidak ada lagi di SendWia. Perbarui status di tab WhatsApp resmi.",
  template_pending: "Template masih menunggu persetujuan Meta.",
  template_rejected: "Template ditolak Meta. Cek alasannya di tab WhatsApp resmi.",
  official_template_only: "Sudah lewat 24 jam sejak pelanggan terakhir chat. Kirim template dulu dari Daftar akun.",
  recipient_unsubscribed: "Pelanggan ini sudah membalas STOP, jadi tidak bisa dikirimi pesan.",
  spend_limit_reached: "Batas pengeluaran di SendWia tercapai.",
};

export const jelaskan = (kode: string, asli?: string): string => PESAN[kode] ?? (asli ? `SendWia: ${asli.slice(0, 300)}` : "SendWia menolak permintaan ini.");

export async function sendwia<T>(apiKey: string, metode: "GET" | "POST" | "PATCH" | "DELETE", jalur: string, badan?: unknown, idempoten?: string): Promise<T> {
  const berkas = badan instanceof FormData;
  // Aman diulang sekali bila jaringan putus: hanya baca, atau kirim yang membawa Idempotency-Key.
  const bolehUlang = metode === "GET" || !!idempoten;
  for (let coba = 0; ; coba++) {
    let r: Response;
    let teks: string;
    try {
      r = await fetch(`${dasar()}/api/v2${jalur}`, {
        method: metode,
        headers: {
          Authorization: `Bearer ${apiKey}`,
          ...(badan === undefined || berkas ? {} : { "Content-Type": "application/json" }),
          ...(idempoten ? { "Idempotency-Key": idempoten } : {}),
        },
        body: badan === undefined ? undefined : berkas ? badan : JSON.stringify(badan),
        redirect: "error",
        signal: AbortSignal.timeout(berkas ? 60_000 : 15_000),
      });
      teks = await r.text();
    } catch {
      if (bolehUlang && coba < 1) continue;
      throw new GalatSendwia("jaringan", "SendWia tidak bisa dihubungi. Coba lagi sebentar.", false);
    }
    let j: { error?: { code?: string; message?: string } } & Record<string, unknown> = {};
    try {
      j = teks ? JSON.parse(teks) : {};
    } catch {
      // bukan JSON (halaman galat proxy)
    }
    if (r.ok) return j as T;
    if (r.status >= 500 && bolehUlang && coba < 1) continue;
    if (r.status === 401) throw new GalatSendwia("unauthorized", "API key SendWia ditolak. Periksa atau buat key baru.", true);
    const kode = String(j.error?.code ?? `http_${r.status}`);
    throw new GalatSendwia(kode, jelaskan(kode, j.error?.message), r.status < 500);
  }
}

/** X-SendWia-Signature: "t=<unix>,v1=<hex>[,v1=<hex>]", HMAC-SHA256 dari "<t>.<raw body>". */
const UMUR_TANDA = 3 * 86400;
export function tandaSahSendwia(body: string, tanda: string | null, rahasia: string, kini = Math.floor(Date.now() / 1000)): boolean {
  if (!tanda || !rahasia) return false;
  let t = "";
  const v1: string[] = [];
  for (const b of tanda.slice(0, 1000).split(",")) {
    const [k, v] = b.trim().split("=");
    if (k === "t") t = v ?? "";
    else if (k === "v1" && v) v1.push(v);
  }
  // Longgar (3 hari): kiriman diulang bertahap dan bisa diputar ulang; pesan dobel dibuang lewat wa_id yang unik.
  if (!/^\d{9,12}$/.test(t) || Math.abs(kini - Number(t)) > UMUR_TANDA) return false;
  const harap = createHmac("sha256", rahasia).update(`${t}.${body}`).digest();
  return v1.some((h) => {
    const b = Buffer.from(h, "hex");
    return b.length === harap.length && timingSafeEqual(b, harap);
  });
}

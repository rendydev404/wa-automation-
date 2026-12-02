import "server-only";
import type { HasilSpam } from "./spam";

/**
 * Klien jembatan ke layanan pendamping Rust (`cg-core`, direktori `rust-core/`).
 *
 * Arsitektur Opsi 2 (Hybrid):
 *   - Next.js tetap melayani UI & alur aplikasi; Baileys tetap di Node.js sehingga 0 nomor WA perlu scan ulang QR.
 *   - Beban berat CPU/memori & I/O paralel (inferensi ONNX + tokenizer, kNN, regex anti-spam DFA, pembatas laju,
 *     serta pengiriman outbox webhook HMAC/AES-GCM) didelegasikan ke `cg-core` melalui loopback HTTP keep-alive
 *     (`RUST_CORE_URL`, mis. `http://127.0.0.1:8790`).
 *   - Pengaman sirkuit (circuit breaker): bila `RUST_CORE_URL` tidak diatur atau `cg-core` sedang tidak terjangkau
 *     (mis. saat restart container atau uji mandiri), pemanggil langsung jatuh ke implementasi TypeScript lokal tanpa
 *     error dan tanpa jeda jaringan berulang (jeda buka sirkuit 5 dtk).
 */

const JEDA_PUTUS_MS = 5_000;

interface KeadaanSirkuit {
  putusSampai: number;
  logPutus: boolean;
}

const g = globalThis as unknown as { __waRustCore?: KeadaanSirkuit };
const st: KeadaanSirkuit = (g.__waRustCore ??= { putusSampai: 0, logPutus: false });

export function urlRustCore(): string | null {
  const u = process.env.RUST_CORE_URL?.trim();
  return u ? u.replace(/\/+$/, "") : null;
}

function headerInternal(): Record<string, string> {
  const h: Record<string, string> = { "content-type": "application/json" };
  const token = process.env.RUST_CORE_TOKEN?.trim();
  if (token) h["x-cg-internal-token"] = token;
  return h;
}

/** Atur ulang status pengaman sirkuit (dipakai pengujian). */
export function resetSirkuitRust(): void {
  st.putusSampai = 0;
  st.logPutus = false;
}

async function panggilRust<T>(jalur: string, body: unknown, batasMs = 3_000): Promise<T | undefined> {
  const basis = urlRustCore();
  if (!basis) return undefined;
  const kini = Date.now();
  if (kini < st.putusSampai) return undefined;

  try {
    const res = await fetch(`${basis}${jalur}`, {
      method: "POST",
      headers: headerInternal(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(batasMs),
      cache: "no-store",
    });
    if (!res.ok) {
      // 503 (mis. model ONNX tidak ada di disk): jatuh ke lokal tanpa memutus sirkuit endpoint lain.
      if (res.status >= 500 && res.status !== 503) {
        st.putusSampai = Date.now() + JEDA_PUTUS_MS;
      }
      return undefined;
    }
    if (st.logPutus) {
      console.info("[rust-core] koneksi ke cg-core pulih");
      st.logPutus = false;
    }
    st.putusSampai = 0;
    return (await res.json()) as T;
  } catch (e) {
    st.putusSampai = Date.now() + JEDA_PUTUS_MS;
    if (!st.logPutus) {
      console.warn(`[rust-core] cg-core belum terjangkau (${e instanceof Error ? e.message : e}), memakai jalur lokal sementara`);
      st.logPutus = true;
    }
    return undefined;
  }
}

export interface StatusRustCore {
  ok: boolean;
  versi: string;
  uptime_dtk: number;
  ml_siap: boolean;
  ml_galat?: string;
  webhook_siap: boolean;
  inferensi: number;
  hit_cache: number;
}

export async function rustSehat(): Promise<StatusRustCore | null> {
  const basis = urlRustCore();
  if (!basis) return null;
  try {
    const res = await fetch(`${basis}/health`, {
      signal: AbortSignal.timeout(1_500),
      cache: "no-store",
    });
    if (!res.ok) return null;
    return (await res.json()) as StatusRustCore;
  } catch {
    return null;
  }
}

/**
 * Hitung embedding 384 dimensi lewat `cg-core`.
 * Mengembalikan `undefined` bila `cg-core` tidak aktif/terjangkau (pemanggil memakai ONNX lokal),
 * atau `Float32Array | null` bila dijawab `cg-core` (sehingga proses Node tidak perlu memuat model ONNX 85+ MB).
 */
export async function embedViaRust(teks: string, jenis: "query" | "passage" = "query"): Promise<Float32Array | null | undefined> {
  const r = await panggilRust<{ vektor: number[] | null }>("/v1/ml/embed", { teks, jenis }, 4_000);
  if (r === undefined) return undefined;
  return r.vektor ? Float32Array.from(r.vektor) : null;
}

export async function embedBatchViaRust(
  butir: { teks: string; jenis?: "query" | "passage" }[],
): Promise<(Float32Array | null)[] | undefined> {
  const r = await panggilRust<{ hasil: { vektor: number[] | null }[] }>("/v1/ml/embed-batch", { butir }, 10_000);
  if (r === undefined) return undefined;
  return r.hasil.map((x) => (x.vektor ? Float32Array.from(x.vektor) : null));
}

export async function periksaSpamViaRust(teks: string): Promise<HasilSpam | undefined> {
  return panggilRust<HasilSpam>("/v1/teks/spam", { teks }, 1_000);
}

export async function hitungLajuViaRust(
  kunci: string,
  batas: number,
  jendelaMs: number,
): Promise<{ boleh: boolean; sisa: number; reset_ms: number } | undefined> {
  return panggilRust<{ boleh: boolean; sisa: number; reset_ms: number }>("/v1/laju/cek", { kunci, batas, jendela_ms: jendelaMs }, 800);
}

export async function picuWebhookViaRust(menunggu = false): Promise<number | undefined> {
  const r = await panggilRust<{ ok: boolean; terkirim?: number }>("/v1/webhook/picu", { menunggu }, menunggu ? 15_000 : 1_000);
  if (!r?.ok) return undefined;
  return r.terkirim ?? 0;
}

export async function kirimWebhookLangsungViaRust(
  url: string,
  body: string,
  opsi: { rahasiaTerenkripsi?: string; rahasiaMentah?: string },
): Promise<{ ok: boolean; status: number; galat?: string; ms: number } | undefined> {
  return panggilRust<{ ok: boolean; status: number; galat?: string; ms: number }>(
    "/v1/webhook/kirim-langsung",
    { url, body, rahasia_terenkripsi: opsi.rahasiaTerenkripsi, rahasia_mentah: opsi.rahasiaMentah },
    7_000,
  );
}

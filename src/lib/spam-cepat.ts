import "server-only";
import { periksaSpamViaRust } from "./rust-core";
import { type HasilSpam, periksaSpam } from "./spam";

/**
 * Penyaring spam promosi judi online: memakai DFA regex linear-time di `cg-core` (Rust, kebal ReDoS) bila aktif,
 * dan otomatis jatuh ke `periksaSpam` lokal (0 ms) bila `cg-core` tidak diatur atau belum terjangkau.
 */
export async function periksaSpamCepat(teks: string): Promise<HasilSpam> {
  if (!teks || teks.length < 8) return { spam: false, skor: 0, sinyal: [] };
  return (await periksaSpamViaRust(teks)) ?? periksaSpam(teks);
}

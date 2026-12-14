import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Aset merek untuk berkas ekspor (logo ChatGercep + font Plus Jakarta Sans, lisensi OFL), dari folder ekspor/aset di
 * akar proyek. Ikut ke build standalone lewat outputFileTracingIncludes (next.config.ts). Dibaca sekali per proses.
 */
const DIR = path.join(process.cwd(), "ekspor", "aset");

export interface AsetEkspor {
  logo: Buffer;
  /** Ukuran asli logo (px). */
  logoLebar: number;
  logoTinggi: number;
  fontBiasa: Buffer;
  fontTebal: Buffer;
  fontSemi: Buffer;
}

const g = globalThis as unknown as { __waAsetEkspor?: Promise<AsetEkspor> };

/** Lebar & tinggi PNG dari kepala IHDR. */
const ukuranPng = (b: Buffer): { w: number; h: number } => ({ w: b.readUInt32BE(16), h: b.readUInt32BE(20) });

export function asetEkspor(): Promise<AsetEkspor> {
  return (g.__waAsetEkspor ??= Promise.all(
    ["logo-chatgercep.png", "PlusJakartaSans-Regular.ttf", "PlusJakartaSans-Bold.ttf", "PlusJakartaSans-SemiBold.ttf"].map((f) => readFile(path.join(DIR, f))),
  )
    .then(([logo, fontBiasa, fontTebal, fontSemi]) => {
      const { w, h } = ukuranPng(logo);
      return { logo, logoLebar: w, logoTinggi: h, fontBiasa, fontTebal, fontSemi };
    })
    .catch((e) => {
      delete g.__waAsetEkspor;
      throw e;
    }));
}

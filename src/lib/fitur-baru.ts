import "server-only";
import { db, sekarang } from "./db";
import { FITUR_BARU, type FiturBaru, KUNCI_LIHAT, jalurFiturBaru } from "./fitur-baru-def";
import { nomorMilik } from "./numbers";
import { katalogBoleh } from "./katalog";
import { izinPintarBerlaku, katalogPintarBoleh } from "./katalog-pintar";
import { statusFunnel } from "./funnel";

/**
 * Pengumuman fitur baru yang ditampilkan ke pengguna ini sekarang, atau null (lib/fitur-baru-def.ts). Satu query
 * primary key users + daftar nomor dari cache. Tidak untuk akun yang masih di tur awal (belum menyelesaikan tur
 * dasbor), akun yang dibuat setelah fiturnya rilis, atau yang sudah melihatnya / sudah memutar turnya.
 */
export async function pengumumanFiturBaru(userId: number, kini = sekarang()): Promise<{ f: FiturBaru; tujuan: string } | null> {
  const aktif = FITUR_BARU.filter((f) => kini >= f.rilis && kini < f.rilis + f.berlakuHari * 86400);
  if (!aktif.length) return null;
  const sql = await db();
  const [u] = await sql<{ tur_selesai: string[]; created_at: number }[]>`SELECT tur_selesai, created_at FROM users WHERE id = ${userId}`;
  if (!u || !u.tur_selesai.includes("dashboard")) return null;
  const nomor = await nomorMilik(userId);
  const nomorQr = nomor.find((n) => n.jalur !== "resmi");
  for (const f of aktif) {
    if ((!f.syarat && Number(u.created_at) >= f.rilis) || u.tur_selesai.includes(KUNCI_LIHAT(f.kode)) || u.tur_selesai.includes(f.tur)) continue;
    if (f.syarat === "katalog-pintar" && !(await katalogPintarBoleh(userId))) continue;
    if (f.syarat === "funnel") {
      // Fitur custom per nomor: hanya akun yang punya nomor dengan Funnel Lead berjalan; diarahkan ke nomor itu.
      let tujuan: number | null = null;
      for (const n of nomor) {
        if (!(await statusFunnel(n)).aktif) continue;
        tujuan = n.id;
        break;
      }
      if (tujuan === null) continue;
      return { f, tujuan: jalurFiturBaru(f, tujuan) };
    }
    if (f.syarat === "salin-katalog") {
      // Hanya akun berkatalog dengan 2+ nomor; diarahkan ke nomor yang katalognya sudah berisi (tombol salin ada di sana).
      if (nomor.length < 2 || !(await katalogBoleh(userId))) continue;
      const [r] = await sql<{ number_id: number }[]>`SELECT number_id FROM produk WHERE number_id IN ${sql(nomor.map((n) => n.id))} LIMIT 1`;
      if (!r) continue;
      return { f, tujuan: jalurFiturBaru(f, r.number_id) };
    }
    if (f.tujuan === "nomor-statistik" && nomor[0]) return { f, tujuan: jalurFiturBaru(f, nomor[0].id) };
    if (f.tujuan === "nomor-qr" && nomorQr) return { f, tujuan: jalurFiturBaru(f, nomorQr.id) };
    if (f.tujuan === "nomor-katalog" && nomor[0]) {
      // Katalog Pintar diizinkan per nomor: arahkan ke nomor yang benar-benar diizinkan.
      const n = f.syarat === "katalog-pintar" ? (nomor.find((x) => izinPintarBerlaku(x)) ?? nomor[0]) : nomor[0];
      return { f, tujuan: jalurFiturBaru(f, n.id) };
    }
  }
  return null;
}

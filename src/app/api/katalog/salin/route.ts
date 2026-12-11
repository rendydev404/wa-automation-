import { fiturBoleh } from "@/lib/mesin/lisensi";
import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { katalogBoleh } from "@/lib/katalog";
import { statusPintar } from "@/lib/katalog-pintar";
import { type HasilSalin, SalinError, daftarTujuanSalin, salinKatalog } from "@/lib/katalog-salin";
import { getUser } from "@/lib/session";
import { teksPermintaan } from "@/lib/bahasa-server";
import { staf } from "@/lib/peran";
import type { Nomor } from "@/lib/numbers";
import type { User } from "@/lib/session";

const galat = (pesan: string, status = 400) => NextResponse.json({ error: pesan }, { status });

/** Pengguna + nomor asal yang katalognya boleh disalin (pemilik dengan katalog aktif, atau staf). */
async function akses(numberId: unknown): Promise<{ user: User; nomor: Nomor & { user_id: number }; t: (id: string, en: string) => string; b: string } | Response> {
  if (!fiturBoleh("katalog")) return galat("Fitur ini dinonaktifkan oleh ChatGerCep.", 403);
  const [user, { b, t }] = await Promise.all([getUser(), teksPermintaan()]);
  if (!user) return galat(t("Sesi berakhir. Silakan login kembali.", "Your session has ended. Please sign in again."), 401);
  const nomor = await nomorUntuk(user, numberId);
  if (!nomor || nomor.user_id === null) return galat(t("Nomor tidak ditemukan.", "Number not found."), 404);
  if (!staf(user.peran) && !(await katalogBoleh(nomor.user_id)))
    return galat(t("Katalog produk tersedia untuk paket berbayar.", "The product catalog is available on paid plans."), 403);
  return { user, nomor: nomor as Nomor & { user_id: number }, t, b };
}

/** Nomor lain di akun yang sama (tujuan salin): ?number_id= */
export async function GET(req: Request) {
  const a = await akses(new URL(req.url).searchParams.get("number_id"));
  if (a instanceof Response) return a;
  return NextResponse.json({ tujuan: await daftarTujuanSalin(a.nomor.id, a.nomor.user_id) }, { headers: { "Cache-Control": "no-store" } });
}

/** Salin produk ke satu atau beberapa nomor: { number_id, ke: number[], produk: number[], timpa: boolean } */
export async function POST(req: Request) {
  const isi = (await req.json().catch(() => ({}))) as { number_id?: number; ke?: unknown; produk?: unknown; timpa?: unknown };
  const a = await akses(isi.number_id);
  if (a instanceof Response) return a;
  const ke = Array.isArray(isi.ke) ? [...new Set(isi.ke.map(Number))].slice(0, 50) : [];
  const produk = Array.isArray(isi.produk) ? isi.produk.map(Number) : [];
  if (!ke.length) return galat(a.t("Pilih nomor tujuan dulu.", "Choose a target number first."));

  const hasil: ({ id: number } & ({ ok: true; hasil: HasilSalin } | { ok: false; error: string }))[] = [];
  for (const id of ke) {
    // Tujuan harus milik akun yang sama dengan nomor asal (staf yang membuka akun pengguna pun tidak bisa menyeberang akun).
    const tujuan = await nomorUntuk(a.user, id);
    if (!tujuan || tujuan.user_id !== a.nomor.user_id || tujuan.id === a.nomor.id) {
      hasil.push({ id, ok: false, error: a.t("Nomor tujuan tidak ditemukan di akun ini.", "Target number not found in this account.") });
      continue;
    }
    try {
      const materi = (await statusPintar(tujuan.id)).aktif;
      hasil.push({ id, ok: true, hasil: await salinKatalog(a.nomor.id, tujuan.id, produk, { timpa: isi.timpa === true, materi }) });
      revalidatePath(`/nomor/${tujuan.id}`);
    } catch (e) {
      if (!(e instanceof SalinError)) throw e;
      hasil.push({ id, ok: false, error: (a.b === "en" && e.en) || e.message });
    }
  }
  if (hasil.some((h) => h.ok)) catatFitur(a.user.id, "katalog.salin");
  return NextResponse.json({ hasil });
}

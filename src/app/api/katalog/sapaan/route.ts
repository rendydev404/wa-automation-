import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { MateriError, katalogPintarBoleh, simpanSapaan } from "@/lib/katalog-pintar";
import { getUser } from "@/lib/session";
import { teksPermintaan } from "@/lib/bahasa-server";
import { staf } from "@/lib/peran";

/** Simpan pengaturan sapaan pertama untuk lead (Katalog Pintar) satu nomor. */
export async function POST(req: Request) {
  const [user, { b, t }] = await Promise.all([getUser(), teksPermintaan()]);
  if (!user) return NextResponse.json({ error: t("Sesi berakhir. Silakan login kembali.", "Your session has ended. Please sign in again.") }, { status: 401 });
  const isi = (await req.json().catch(() => ({}))) as { number_id?: number; aktif?: boolean; cakupan?: string; teks?: string; pilihan?: boolean; materi?: number[] };
  const nomor = await nomorUntuk(user, isi.number_id);
  if (!nomor) return NextResponse.json({ error: t("Nomor tidak ditemukan.", "Number not found.") }, { status: 404 });
  if (!staf(user.peran) && !(await katalogPintarBoleh(nomor.user_id)))
    return NextResponse.json({ error: t("Katalog Pintar belum aktif untuk akun ini.", "Smart Catalog isn't active for this account.") }, { status: 403 });
  try {
    await simpanSapaan(nomor.id, {
      aktif: !!isi.aktif,
      cakupan: isi.cakupan === "semua" ? "semua" : "iklan",
      teks: String(isi.teks ?? ""),
      pilihan: isi.pilihan !== false,
      materi: Array.isArray(isi.materi) ? isi.materi.map(Number) : [],
    });
  } catch (e) {
    if (e instanceof MateriError) return NextResponse.json({ error: (b === "en" && e.en) || e.message }, { status: 400 });
    throw e;
  }
  revalidatePath(`/nomor/${nomor.id}`);
  catatFitur(user.id, "katalog.sapaan");
  return NextResponse.json({ ok: true });
}

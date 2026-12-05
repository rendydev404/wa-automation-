import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { BATAS_MATERI } from "@/lib/katalog-def";
import { MateriError, geserMateri, hapusMateri, katalogPintarBoleh, simpanMateri } from "@/lib/katalog-pintar";
import { getUser } from "@/lib/session";
import { teksPermintaan } from "@/lib/bahasa-server";
import { staf } from "@/lib/peran";
import type { User } from "@/lib/session";

const galat = (pesan: string, status = 400) => NextResponse.json({ error: pesan }, { status });

/** Pengguna + nomor yang boleh diubah materinya (pemilik nomor dengan Katalog Pintar aktif, atau staf). */
async function akses(numberId: unknown): Promise<{ user: User; nomorId: number; t: (id: string, en: string) => string; b: string } | Response> {
  const [user, { b, t }] = await Promise.all([getUser(), teksPermintaan()]);
  if (!user) return galat(t("Sesi berakhir. Silakan login kembali.", "Your session has ended. Please sign in again."), 401);
  const nomor = await nomorUntuk(user, numberId);
  if (!nomor) return galat(t("Nomor tidak ditemukan.", "Number not found."), 404);
  if (!staf(user.peran) && !(await katalogPintarBoleh(nomor.user_id)))
    return galat(t("Katalog Pintar belum aktif untuk akun ini. Hubungi CS ChatGerCep untuk mengaktifkannya.", "Smart Catalog isn't active for this account. Contact ChatGerCep support to enable it."), 403);
  return { user, nomorId: nomor.id, t, b };
}

/** Tambah/ubah satu materi (multipart karena bisa membawa berkas gambar/video/PDF). */
export async function POST(req: Request) {
  if (Number(req.headers.get("content-length") ?? 0) > BATAS_MATERI.videoByte + 256 * 1024) {
    const { t } = await teksPermintaan();
    return galat(t("Berkas terlalu besar (video maksimal 16 MB, PDF 10 MB, gambar 5 MB).", "File is too large (video max 16 MB, PDF 10 MB, image 5 MB)."), 413);
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return galat("Isian tidak terbaca.");
  }
  const a = await akses(form.get("number_id"));
  if (a instanceof Response) return a;
  const idMentah = Number(form.get("id"));
  const produkId = Number(form.get("produk_id"));
  if (!Number.isInteger(produkId) || produkId <= 0) return galat(a.t("Item katalog tidak valid.", "Invalid catalog item."));
  const f = form.get("berkas");
  let berkas: Uint8Array | null | undefined;
  let namaAsli: string | null = null;
  if (f instanceof File && f.size > 0) {
    berkas = new Uint8Array(await f.arrayBuffer());
    namaAsli = f.name;
  } else if (form.get("hapus_berkas") === "1") berkas = null;
  try {
    const id = await simpanMateri(a.nomorId, {
      id: Number.isInteger(idMentah) && idMentah > 0 ? idMentah : undefined,
      produkId,
      topik: String(form.get("topik") ?? "").slice(0, 200),
      teks: String(form.get("teks") ?? "").slice(0, 3000),
      berkas,
      namaAsli,
    });
    revalidatePath(`/nomor/${a.nomorId}`);
    catatFitur(a.user.id, idMentah > 0 ? "katalog.materi.ubah" : "katalog.materi.tambah");
    return NextResponse.json({ ok: true, id });
  } catch (e) {
    if (e instanceof MateriError) return galat((a.b === "en" && e.en) || e.message);
    throw e;
  }
}

/** Hapus satu materi: ?number_id=&id= */
export async function DELETE(req: Request) {
  const q = new URL(req.url).searchParams;
  const a = await akses(q.get("number_id"));
  if (a instanceof Response) return a;
  const id = Number(q.get("id"));
  if (Number.isInteger(id) && id > 0) await hapusMateri(a.nomorId, id);
  revalidatePath(`/nomor/${a.nomorId}`);
  return NextResponse.json({ ok: true });
}

/** Geser urutan: { number_id, id, arah: -1 | 1 } */
export async function PATCH(req: Request) {
  const isi = (await req.json().catch(() => ({}))) as { number_id?: number; id?: number; arah?: number };
  const a = await akses(isi.number_id);
  if (a instanceof Response) return a;
  if (Number.isInteger(isi.id) && (isi.arah === 1 || isi.arah === -1)) await geserMateri(a.nomorId, isi.id!, isi.arah);
  revalidatePath(`/nomor/${a.nomorId}`);
  return NextResponse.json({ ok: true });
}

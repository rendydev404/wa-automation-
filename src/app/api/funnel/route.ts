import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { bolehLihatChat, nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { teksPermintaan } from "@/lib/bahasa-server";
import { awalPeriode, daftarFunnel, rekapFunnel, simpanNamaTahap, statusFunnel, ubahTahap } from "@/lib/funnel";
import { periodeSah } from "@/lib/funnel-def";
import { getUser } from "@/lib/session";

const TANPA_CACHE = { "Cache-Control": "no-store" };

/** Pengguna + nomornya, hanya bila Funnel Lead diizinkan di nomor itu dan ia boleh melihat chat nomor itu. */
async function akses(id: unknown) {
  const [user, { t }] = await Promise.all([getUser(), teksPermintaan()]);
  if (!user) return { galat: NextResponse.json({ error: t("Sesi berakhir. Silakan login kembali.", "Your session has ended. Please sign in again.") }, { status: 401, headers: TANPA_CACHE }) };
  const nomor = await nomorUntuk(user, id);
  if (!nomor || !bolehLihatChat(user, nomor) || !(await statusFunnel(nomor)).diizinkan)
    return { galat: NextResponse.json({ error: t("Nomor tidak ditemukan.", "Number not found.") }, { status: 404, headers: TANPA_CACHE }) };
  return { galat: null, user, nomor, t };
}

/**
 * Rekap & daftar kontak funnel satu nomor. ?nomor=&hari=7|30|90|0&tahap=0-4&t=&k= (kursor halaman berikutnya);
 * rekap ikut hanya di halaman pertama (tanpa kursor).
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const a = await akses(sp.get("nomor"));
  if (a.galat) return a.galat;
  const sejak = awalPeriode(periodeSah(sp.get("hari")));
  const t = Number(sp.get("t"));
  const k = sp.get("k");
  const kursor = Number.isInteger(t) && t > 0 && k ? { t, k: k.slice(0, 64) } : null;
  const [rekap, hasil] = await Promise.all([kursor ? null : rekapFunnel(a.nomor.id, sejak), daftarFunnel(a.nomor.id, { tahap: Number(sp.get("tahap")) || 0, sejak, kursor })]);
  return NextResponse.json({ rekap, ...hasil }, { headers: TANPA_CACHE });
}

/** { number_id, aksi: "tahap", kunci, tahap } = koreksi tahap satu kontak; { number_id, aksi: "nama", nama: [4] } = nama tahap. */
export async function POST(req: Request) {
  const isi = (await req.json().catch(() => ({}))) as { number_id?: number; aksi?: string; kunci?: string; tahap?: number; nama?: unknown };
  const a = await akses(isi.number_id);
  if (a.galat) return a.galat;
  if (isi.aksi === "tahap") {
    const ok = typeof isi.kunci === "string" && (await ubahTahap(a.nomor.id, isi.kunci.slice(0, 64), Number(isi.tahap)));
    if (!ok) return NextResponse.json({ error: a.t("Kontak tidak ditemukan.", "Contact not found.") }, { status: 404, headers: TANPA_CACHE });
    catatFitur(a.user.id, "funnel.ubah_tahap");
    return NextResponse.json({ ok: true }, { headers: TANPA_CACHE });
  }
  if (isi.aksi === "nama") {
    const nama = await simpanNamaTahap(a.nomor.id, isi.nama);
    revalidatePath(`/nomor/${a.nomor.id}`);
    catatFitur(a.user.id, "funnel.nama_tahap");
    return NextResponse.json({ ok: true, nama }, { headers: TANPA_CACHE });
  }
  return NextResponse.json({ error: a.t("Permintaan tidak dikenal.", "Unknown request.") }, { status: 400, headers: TANPA_CACHE });
}

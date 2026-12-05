import { NextResponse } from "next/server";
import { katalogPintarBoleh } from "@/lib/katalog-pintar";
import { getUser } from "@/lib/session";
import { teksPermintaan } from "@/lib/bahasa-server";
import { aturNotifProspek, putuskanTelegram, statusTelegram, tautanSambung, telegramSiap } from "@/lib/telegram";

/** Status sambungan Telegram akun ini (dipantau dasbor selagi pengguna menekan Start di Telegram). */
export async function GET() {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  return NextResponse.json(await statusTelegram(user.id), { headers: { "Cache-Control": "no-store" } });
}

/** aksi: "sambung" (buat tautan t.me sekali pakai), "putus", atau "notif" (0 mati, 1 hangat & panas, 2 panas saja). */
export async function POST(req: Request) {
  const [user, { t }] = await Promise.all([getUser(), teksPermintaan()]);
  if (!user) return NextResponse.json({ error: t("Sesi berakhir. Silakan login kembali.", "Your session has ended. Please sign in again.") }, { status: 401 });
  if (!(await katalogPintarBoleh(user.id)))
    return NextResponse.json({ error: t("Fitur Katalog Pintar belum aktif untuk akun ini.", "Smart Catalog is not active for this account.") }, { status: 403 });
  const isi = (await req.json().catch(() => ({}))) as { aksi?: string; notif?: number };
  if (isi.aksi === "sambung") {
    if (!telegramSiap()) return NextResponse.json({ error: t("Bot Telegram belum disiapkan oleh ChatGerCep.", "The Telegram bot hasn't been set up by ChatGerCep yet.") }, { status: 503 });
    return NextResponse.json({ url: await tautanSambung(user.id) });
  }
  if (isi.aksi === "putus") {
    await putuskanTelegram(user.id);
    return NextResponse.json({ ok: true });
  }
  if (isi.aksi === "notif" && (isi.notif === 0 || isi.notif === 1 || isi.notif === 2)) {
    await aturNotifProspek(user.id, isi.notif);
    return NextResponse.json({ ok: true });
  }
  return NextResponse.json({ error: t("Permintaan tidak dikenal.", "Unknown request.") }, { status: 400 });
}

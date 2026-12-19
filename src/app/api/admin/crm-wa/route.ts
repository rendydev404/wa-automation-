import { NextResponse } from "next/server";
import { staf } from "@/lib/peran";
import { getUser } from "@/lib/session";

/**
 * Penyegaran Inbox CRM: GET ?v=<versi>&chat=<id>. Tidak ada yang berubah sejak versi itu = 204 tanpa query chat sama
 * sekali (versi ada di memori), jadi polling tetap ringan.
 */
export async function GET(req: Request) {
  const kepala = { "Cache-Control": "no-store" };
  const user = await getUser();
  if (!user || !staf(user.peran)) return NextResponse.json({ error: "Tidak diizinkan." }, { status: user ? 403 : 401, headers: kepala });
  const q = new URL(req.url).searchParams;
  const { dataInbox, versiInbox } = await import("@/lib/crm-wa");
  if (q.get("v") === versiInbox()) return new NextResponse(null, { status: 204, headers: kepala });
  const chat = Number(q.get("chat"));
  return NextResponse.json(await dataInbox(Number.isInteger(chat) && chat > 0 ? chat : null), { headers: kepala });
}

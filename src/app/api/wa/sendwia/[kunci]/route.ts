import { NextResponse } from "next/server";
import { modeMesin } from "@/lib/mode";

/**
 * Webhook SendWia untuk WhatsApp resmi CRM: /api/wa/sendwia/{kunci}. Publik (tanpa cookie, lihat proxy.ts); keabsahan
 * dari X-SendWia-Signature. Ditulis dulu ke database baru dijawab 200: kalau gagal, SendWia mengirim ulang.
 */
const MAKS_BODY = 512 * 1024;
const kepala = { "Cache-Control": "no-store" };

export async function POST(req: Request, ctx: { params: Promise<{ kunci: string }> }) {
  if (modeMesin()) return NextResponse.json({ ok: false }, { status: 404, headers: kepala });
  const { kunci } = await ctx.params;
  if (Number(req.headers.get("content-length") ?? 0) > MAKS_BODY) return NextResponse.json({ ok: false }, { status: 413, headers: kepala });
  const body = await req.text();
  if (body.length > MAKS_BODY) return NextResponse.json({ ok: false }, { status: 413, headers: kepala });
  const { terimaWebhookCrm } = await import("@/lib/crm-wa");
  const kode = await terimaWebhookCrm(kunci, body, req.headers.get("x-sendwia-signature")).catch((e) => {
    console.error("[crm-wa] webhook gagal:", e instanceof Error ? e.message : e);
    return 500;
  });
  return NextResponse.json({ ok: kode === 200 }, { status: kode, headers: kepala });
}

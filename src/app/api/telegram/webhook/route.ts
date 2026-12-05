import { timingSafeEqual } from "node:crypto";
import { rahasiaWebhook, tanganiUpdate, telegramSiap } from "@/lib/telegram";

/**
 * Webhook bot Telegram notifikasi prospek (src/lib/telegram.ts). Hanya permintaan dengan token rahasia yang benar
 * (didaftarkan lewat setWebhook) yang diproses; selalu dijawab 200 supaya Telegram tidak mengirim ulang.
 */
export async function POST(req: Request) {
  if (!telegramSiap()) return new Response("off", { status: 404 });
  const kiriman = Buffer.from(req.headers.get("x-telegram-bot-api-secret-token") ?? "");
  const harus = Buffer.from(rahasiaWebhook());
  if (kiriman.length !== harus.length || !timingSafeEqual(kiriman, harus)) return new Response("forbidden", { status: 403 });
  if (Number(req.headers.get("content-length") ?? 0) > 256 * 1024) return new Response("ok");
  try {
    await tanganiUpdate(await req.json());
  } catch (e) {
    console.warn(`[telegram] update gagal diproses: ${e instanceof Error ? e.message : e}`);
  }
  return new Response("ok");
}

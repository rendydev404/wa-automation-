import { tandaSah } from "@/lib/sinkron";
import { konfigurasiAa, mintaSinkronAa } from "@/lib/sinkron-aa";

/**
 * Sinyal dari server akbaralatas.com: "data produk/harga/promo/pengumuman berubah". Badan hanya berisi hash, tanpa data.
 * Sah bila tanda tangan HMAC cocok (SINKRON_AA_RAHASIA) dan waktunya <= 5 menit; sinyal palsu ditolak tanpa menarik
 * apa pun. Tarikan /pengetahuan.json sebenarnya ditunda beberapa detik supaya sinyal beruntun digabung.
 */
export async function POST(req: Request) {
  const { rahasia } = konfigurasiAa();
  if (!rahasia) return Response.json({ error: "Sinkron akbaralatas belum dikonfigurasi." }, { status: 503 });
  if (Number(req.headers.get("content-length") ?? 0) > 4096) return Response.json({ error: "Terlalu besar." }, { status: 413 });
  const badan = await req.text();
  if (badan.length > 4096 || !tandaSah(badan, req.headers.get("x-kb-waktu"), req.headers.get("x-kb-tanda"), rahasia)) {
    return Response.json({ error: "Tanda tangan tidak sah." }, { status: 401 });
  }
  mintaSinkronAa();
  return Response.json({ ok: true }, { status: 202 });
}

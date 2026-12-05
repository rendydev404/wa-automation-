import { nomorUntuk } from "@/lib/akses";
import { berkasMateri } from "@/lib/katalog-pintar";
import { getUser } from "@/lib/session";

/**
 * Berkas satu materi Katalog Pintar (pratinjau dashboard & Uji bot). Hanya pemilik nomor (atau staf). Mendukung Range
 * supaya video bisa diputar & digeser di browser tanpa mengunduh semuanya dulu.
 */
export async function GET(req: Request) {
  const user = await getUser();
  const id = Number(new URL(req.url).searchParams.get("id"));
  const f = user && Number.isInteger(id) && id > 0 ? await berkasMateri(id) : undefined;
  if (!user || !f || !(await nomorUntuk(user, f.numberId))) return new Response("Not found", { status: 404 });
  const total = f.data.length;
  const dasar = { "Content-Type": f.mime, "Cache-Control": "private, max-age=86400", "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes" };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get("range") ?? "");
  if (range && (range[1] || range[2])) {
    const awal = range[1] ? Number(range[1]) : Math.max(0, total - Number(range[2]));
    const akhir = range[1] && range[2] ? Math.min(Number(range[2]), total - 1) : total - 1;
    if (awal >= total || awal > akhir) return new Response(null, { status: 416, headers: { ...dasar, "Content-Range": `bytes */${total}` } });
    return new Response(new Uint8Array(f.data.subarray(awal, akhir + 1)), {
      status: 206,
      headers: { ...dasar, "Content-Range": `bytes ${awal}-${akhir}/${total}`, "Content-Length": String(akhir - awal + 1) },
    });
  }
  return new Response(new Uint8Array(f.data), { headers: { ...dasar, "Content-Length": String(total) } });
}

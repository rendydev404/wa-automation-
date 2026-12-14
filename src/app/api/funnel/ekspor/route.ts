import { NextResponse } from "next/server";
import { bolehLihatChat, nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { KEPALA_KONTAK, KEPALA_PESAN, eksporKontak, eksporPesan, statusFunnel, waktuWibCsv } from "@/lib/funnel";
import { namaTahap } from "@/lib/funnel-def";
import { getUser } from "@/lib/session";

/**
 * Ekspor CSV satu nomor Funnel Lead: ?nomor=&jenis=kontak (kontak + semua label) | pesan (riwayat chat yang masih
 * tersimpan). Dialirkan per 500 baris (kursor PostgreSQL), jadi memori server tetap kecil walau datanya besar.
 * UTF-8 dengan BOM supaya huruf & emoji terbaca benar di Excel.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const user = await getUser();
  const nomor = user ? await nomorUntuk(user, sp.get("nomor")) : undefined;
  if (!user || !nomor || !bolehLihatChat(user, nomor) || !(await statusFunnel(nomor)).diizinkan)
    return NextResponse.json({ error: "Tidak ditemukan." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const jenis = sp.get("jenis") === "pesan" ? "pesan" : "kontak";
  const kepala = jenis === "pesan" ? KEPALA_PESAN : KEPALA_KONTAK;
  const sumber = jenis === "pesan" ? eksporPesan(nomor.id) : eksporKontak(nomor.id, namaTahap(nomor.funnel_nama));
  const enc = new TextEncoder();
  const aliran = new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(enc.encode(`﻿${kepala.join(",")}\r\n`));
    },
    async pull(c) {
      try {
        const { value, done } = await sumber.next();
        if (done) return c.close();
        if (value.length) c.enqueue(enc.encode(`${value.join("\r\n")}\r\n`));
      } catch (e) {
        c.error(e);
      }
    },
    async cancel() {
      await sumber.return(undefined); // unduhan dibatalkan: kursor PostgreSQL ditutup
    },
  });
  catatFitur(user.id, jenis === "pesan" ? "funnel.ekspor_pesan" : "funnel.ekspor_kontak");
  const nama = `${jenis === "pesan" ? "riwayat-chat" : "kontak-funnel"}-${(nomor.wa_id ?? String(nomor.id)).slice(-12)}-${waktuWibCsv(Math.floor(Date.now() / 1000)).slice(0, 10)}.csv`;
  return new NextResponse(aliran, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${nama}"`,
      "Cache-Control": "no-store",
    },
  });
}

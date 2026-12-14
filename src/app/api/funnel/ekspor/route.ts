import { NextResponse } from "next/server";
import { bolehLihatChat, nomorUntuk } from "@/lib/akses";
import { catatFitur } from "@/lib/analitik";
import { KEPALA_KONTAK, KEPALA_PESAN, eksporKontak, eksporPesan, statusFunnel, waktuWibCsv } from "@/lib/funnel";
import { namaTahap, periodeSah } from "@/lib/funnel-def";
import { getUser } from "@/lib/session";

/**
 * Ekspor satu nomor Funnel Lead. ?nomor=&jenis=
 *   - excel  : buku kerja bermerek ChatGercep (Ringkasan, Kontak & label, Riwayat chat), data lengkap, dialirkan.
 *   - pdf    : laporan bermerek ChatGercep untuk dibaca/dibagikan; ikut periode (&hari=) & tahap (&tahap=) di layar.
 *   - kontak : CSV polos kontak + semua label, untuk impor database (kolom tetap).
 *   - pesan  : CSV polos riwayat chat yang masih tersimpan.
 * CSV & Excel dialirkan per 500 baris (kursor PostgreSQL), jadi memori server tetap kecil walau datanya besar.
 */
export async function GET(req: Request) {
  const sp = new URL(req.url).searchParams;
  const user = await getUser();
  const nomor = user ? await nomorUntuk(user, sp.get("nomor")) : undefined;
  if (!user || !nomor || !bolehLihatChat(user, nomor) || !(await statusFunnel(nomor)).diizinkan)
    return NextResponse.json({ error: "Tidak ditemukan." }, { status: 404, headers: { "Cache-Control": "no-store" } });
  const j = sp.get("jenis");
  const jenis = j === "pesan" || j === "excel" || j === "pdf" ? j : "kontak";
  const tanggal = waktuWibCsv(Math.floor(Date.now() / 1000)).slice(0, 10);
  const dasarNama = `funnel-lead-${(nomor.wa_id ?? String(nomor.id)).slice(-12)}-${tanggal}`;
  const unduh = (nama: string, tipe: string) => ({ "Content-Type": tipe, "Content-Disposition": `attachment; filename="${nama}"`, "Cache-Control": "no-store" });

  if (jenis === "pdf") {
    const { pdfFunnel } = await import("@/lib/ekspor/funnel-ekspor");
    const isi = await pdfFunnel(nomor, { hari: periodeSah(sp.get("hari")), tahap: Number(sp.get("tahap")) || 0 });
    catatFitur(user.id, "funnel.ekspor_pdf");
    return new NextResponse(Buffer.from(isi), { headers: unduh(`${dasarNama}.pdf`, "application/pdf") });
  }

  let sumber: AsyncGenerator<Buffer | string[]>;
  let awal = "";
  if (jenis === "excel") {
    const { excelFunnel } = await import("@/lib/ekspor/funnel-ekspor");
    sumber = await excelFunnel(nomor);
  } else {
    // UTF-8 dengan BOM supaya huruf & emoji terbaca benar di Excel.
    awal = `\uFEFF${(jenis === "pesan" ? KEPALA_PESAN : KEPALA_KONTAK).join(",")}\r\n`;
    sumber = jenis === "pesan" ? eksporPesan(nomor.id) : eksporKontak(nomor.id, namaTahap(nomor.funnel_nama));
  }
  const enc = new TextEncoder();
  const aliran = new ReadableStream<Uint8Array>({
    start(c) {
      if (awal) c.enqueue(enc.encode(awal));
    },
    async pull(c) {
      try {
        const { value, done } = await sumber.next();
        if (done) return c.close();
        if (Buffer.isBuffer(value)) c.enqueue(new Uint8Array(value));
        else if (value.length) c.enqueue(enc.encode(`${value.join("\r\n")}\r\n`));
      } catch (e) {
        c.error(e);
      }
    },
    async cancel() {
      await sumber.return(undefined); // unduhan dibatalkan: kursor PostgreSQL ditutup
    },
  });
  catatFitur(user.id, jenis === "excel" ? "funnel.ekspor_excel" : jenis === "pesan" ? "funnel.ekspor_pesan" : "funnel.ekspor_kontak");
  return new NextResponse(aliran, {
    headers:
      jenis === "excel"
        ? unduh(`${dasarNama}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
        : unduh(`${jenis === "pesan" ? "riwayat-chat" : "kontak-funnel"}-${(nomor.wa_id ?? String(nomor.id)).slice(-12)}-${tanggal}.csv`, "text/csv; charset=utf-8"),
  });
}

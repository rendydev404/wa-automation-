import "server-only";
import type { PDFFont, PDFPage } from "pdf-lib";
import { formatNomor } from "../format";
import { type BarisPesan, awalPeriode, bahanLaporan, barisKontak, barisPesan, rekapFunnel } from "../funnel";
import { namaTahap, persenDari, sampaiTahap } from "../funnel-def";
import type { Nomor } from "../numbers";
import { asetEkspor } from "./aset";
import { type Lembar, type Sel, bukuExcel } from "./xlsx";

/**
 * Laporan Funnel Lead bermerek ChatGercep: Excel (data lengkap, dialirkan) dan PDF (siap dibaca/dibagikan, mengikuti
 * periode & tahap yang dipilih di layar, dibatasi supaya tetap ringan). CSV polos untuk impor database ada di funnel.ts.
 */

const MINAT_LABEL = ["Dingin", "Hangat", "Panas"] as const;
const MINAT_GAYA = ["dingin", "hangat", "panas"] as const;
const PENGIRIM = ["Pelanggan", "AI", "Admin"] as const;
const STATUS = ["Baru", "Prospek", "Dibisukan", "Bot"] as const;

const fmtWib = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const fmtTgl = new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" });
const waktuWib = (d: number): string => `${fmtWib.format(new Date(d * 1000))} WIB`;
const tanggalWib = (d: number): string => fmtTgl.format(new Date(d * 1000));
const tgl = (d: number | null | undefined): Date | null => (d ? new Date(d * 1000) : null);
const telepon = (t: string | null): string => (t ? formatNomor(t) : "");
const identitas = (n: Nomor): string => `${n.label}${n.wa_id ? ` · ${formatNomor(n.wa_id)}` : ""}`;

// ---------- Excel ----------

/** Buku kerja Excel: Ringkasan, Kontak & label, Riwayat chat. Seluruh data (bukan hanya periode di layar). */
export async function excelFunnel(nomor: Nomor): Promise<AsyncGenerator<Buffer>> {
  const [aset, rekap] = await Promise.all([asetEkspor(), rekapFunnel(nomor.id, 0)]);
  const nama = namaTahap(nomor.funnel_nama);
  const info = `${identitas(nomor)}  ·  Diekspor ${waktuWib(Math.floor(Date.now() / 1000))}  ·  By ChatGercep`;
  const sampai = sampaiTahap(rekap.per);
  const ringkasan: Sel[][] = [
    ...nama.map((n, i): Sel[] => [
      { v: `${i + 1}. ${n}`, gaya: `tahap${i + 1}` as "tahap1" },
      rekap.per[i],
      sampai[i],
      rekap.total ? sampai[i] / rekap.total : 0,
      ["Baru menghubungi, kebutuhannya belum digali", "Sudah tanya-jawab soal kebutuhan & keseriusan", "Sudah sepakat jadwal trial / demo / kunjungan", "Sudah melakukan pembayaran pertama"][i],
    ]),
    [{ v: "Total lead", gaya: "tebal" }, { v: rekap.total, gaya: "tebal" }, null, null, `Konversi ke ${nama[3]}: ${rekap.total ? ((sampai[3] / rekap.total) * 100).toLocaleString("id-ID", { maximumFractionDigits: 1 }) : 0}%`],
  ];
  async function* kontak(): AsyncGenerator<Sel[]> {
    for await (const kel of barisKontak(nomor.id))
      for (const b of kel)
        yield [
          b.nama ?? "",
          telepon(b.telepon),
          b.tahap ? { v: `${b.tahap}. ${nama[b.tahap - 1]}`, gaya: `tahap${b.tahap}` as "tahap1" } : null,
          b.tahap ? (b.otomatis ? "Otomatis (AI)" : "Manual") : "",
          ...b.pada.map(tgl),
          b.minat === null ? null : { v: MINAT_LABEL[b.minat], gaya: MINAT_GAYA[b.minat] },
          b.prospek === null ? "Chat terhapus" : (STATUS[b.prospek] ?? ""),
          b.masuk_n,
          b.bot_n,
          b.manusia_n,
          tgl(b.terakhir_pada),
          b.kunci,
        ];
  }
  async function* pesan(): AsyncGenerator<Sel[]> {
    for await (const kel of barisPesan(nomor.id))
      for (const b of kel) yield [b.nama ?? "", telepon(b.telepon), tgl(b.waktu), PENGIRIM[b.peran] ?? "", b.teks, b.kunci];
  }
  const lembar: Lembar[] = [
    {
      nama: "Ringkasan",
      judul: "Laporan Funnel Lead · Ringkasan",
      info,
      kolom: [
        { judul: "Tahap", lebar: 24 },
        { judul: "Kontak di tahap ini", lebar: 18, jenis: "angka" },
        { judul: "Sampai tahap ini", lebar: 16, jenis: "angka" },
        { judul: "% dari semua lead", lebar: 16, jenis: "persen" },
        { judul: "Keterangan", lebar: 48 },
      ],
      baris: ringkasan,
    },
    {
      nama: "Kontak & label",
      judul: "Laporan Funnel Lead · Kontak & label",
      info,
      kolom: [
        { judul: "Nama", lebar: 26 },
        { judul: "Telepon", lebar: 18 },
        { judul: "Tahap", lebar: 18 },
        { judul: "Sumber tahap", lebar: 14 },
        ...nama.map((n) => ({ judul: `Masuk ${n}`, lebar: 18, jenis: "tanggal" as const })),
        { judul: "Minat", lebar: 10 },
        { judul: "Status chat", lebar: 13 },
        { judul: "Pesan masuk", lebar: 12, jenis: "angka" },
        { judul: "Balasan AI", lebar: 11, jenis: "angka" },
        { judul: "Balasan admin", lebar: 13, jenis: "angka" },
        { judul: "Chat terakhir", lebar: 18, jenis: "tanggal" },
        { judul: "ID kontak", lebar: 34 },
      ],
      baris: kontak(),
    },
    {
      nama: "Riwayat chat",
      judul: "Laporan Funnel Lead · Riwayat chat (30 hari terakhir)",
      info,
      kolom: [
        { judul: "Nama", lebar: 24 },
        { judul: "Telepon", lebar: 18 },
        { judul: "Waktu", lebar: 18, jenis: "tanggal" },
        { judul: "Pengirim", lebar: 11 },
        { judul: "Pesan", lebar: 80, jenis: "bungkus" },
        { judul: "ID kontak", lebar: 34 },
      ],
      baris: pesan(),
    },
  ];
  return bukuExcel(lembar, { png: aset.logo, lebar: aset.logoLebar, tinggi: aset.logoTinggi }, `Laporan Funnel Lead · ${nomor.label}`);
}

// ---------- PDF ----------

const W = 595.28;
const H = 841.89;
const M = 40;
const KONTEN = W - 2 * M;
const BAWAH = 62; // batas bawah konten (di atas footer)

type Warna = [number, number, number];
const hex = (h: string): Warna => [parseInt(h.slice(1, 3), 16) / 255, parseInt(h.slice(3, 5), 16) / 255, parseInt(h.slice(5, 7), 16) / 255];
const C = {
  hijau: hex("#0AA878"),
  biruTua: hex("#0E1B3A"),
  teks: hex("#1F2937"),
  redup: hex("#6B7280"),
  garis: hex("#E5E7EB"),
  zebra: hex("#F2F8F5"),
  abu: hex("#F4F6F8"),
  putih: hex("#FFFFFF"),
  tahap: [hex("#EEF1F4"), hex("#FFF3D6"), hex("#DDF4EB"), hex("#C8EEDD")],
  tahapTeks: [hex("#475569"), hex("#92400E"), hex("#047857"), hex("#065F46")],
  minat: [hex("#64748B"), hex("#B45309"), hex("#DC2626")],
  gelembung: [hex("#F1F3F5"), hex("#DDF4EB"), hex("#E6EEFB")],
};

/** Opsi filter PDF (dari layar): periode lead masuk (hari, 0 = semua) & satu tahap (0 = semua). */
export interface OpsiPdf {
  hari: number;
  tahap: number;
}

/** PDF laporan Funnel Lead (Uint8Array). Dibangun di memori; ukurannya dibatasi oleh bahanLaporan. */
export async function pdfFunnel(nomor: Nomor, o: OpsiPdf): Promise<Uint8Array> {
  const [{ PDFDocument, rgb }, fontkit, aset] = await Promise.all([import("pdf-lib"), import("@pdf-lib/fontkit").then((m) => m.default), asetEkspor()]);
  const sejak = awalPeriode(o.hari);
  const nama = namaTahap(nomor.funnel_nama);
  const [rekap, bahan] = await Promise.all([rekapFunnel(nomor.id, sejak), bahanLaporan(nomor.id, { sejak, tahap: o.tahap })]);

  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  const judulDok = `Laporan Funnel Lead · ${nomor.label}`;
  doc.setTitle(judulDok);
  doc.setAuthor("ChatGercep");
  doc.setCreator("ChatGercep");
  doc.setProducer("ChatGercep");
  const [fR, fB, fS, logo] = await Promise.all([
    doc.embedFont(aset.fontBiasa, { subset: true }),
    doc.embedFont(aset.fontTebal, { subset: true }),
    doc.embedFont(aset.fontSemi, { subset: true }),
    doc.embedPng(aset.logo),
  ]);
  const adaHuruf = new Set(fR.getCharacterSet());
  /** Buang karakter yang tidak ada di font (mis. emoji) supaya tidak jadi kotak kosong. */
  const bersih = (s: string): string =>
    [...s.normalize("NFC")]
      .map((ch) => (ch === "\n" ? "\n" : adaHuruf.has(ch.codePointAt(0)!) ? ch : /\s/u.test(ch) ? " " : ""))
      .join("")
      .replace(/[ \t]+/g, " ")
      .replace(/ *\n */g, "\n")
      .trim();
  const warna = (c: Warna) => rgb(c[0], c[1], c[2]);
  /**
   * Lebar teks dari lebar per huruf yang di-cache (tanpa kerning; selisihnya < 1%). Jauh lebih cepat daripada
   * widthOfTextAtSize untuk tiap kata saat membungkus ribuan pesan.
   */
  const cacheLebar = new Map<PDFFont, Map<string, number>>();
  const ukur = (f: PDFFont, t: string, ukuran: number): number => {
    let m = cacheLebar.get(f);
    if (!m) cacheLebar.set(f, (m = new Map()));
    let w = 0;
    for (const ch of t) {
      let x = m.get(ch);
      if (x === undefined) m.set(ch, (x = f.widthOfTextAtSize(ch, 1000)));
      w += x;
    }
    return (w * ukuran) / 1000;
  };

  let hal: PDFPage = doc.addPage([W, H]);
  let y = H - M;
  const teks = (s: string, x: number, yy: number, f: PDFFont, ukuran: number, c: Warna = C.teks) => hal.drawText(bersih(s), { x, y: yy, font: f, size: ukuran, color: warna(c) });
  const kanan = (s: string, xKanan: number, yy: number, f: PDFFont, ukuran: number, c: Warna = C.teks) => {
    const t = bersih(s);
    hal.drawText(t, { x: xKanan - ukur(f, t, ukuran), y: yy, font: f, size: ukuran, color: warna(c) });
  };
  /** Kotak bersudut bulat; (x, yAtas) = pojok kiri atas. */
  const kotak = (x: number, yAtas: number, w: number, h: number, r: number, isi: Warna, garis?: Warna) => {
    const rr = Math.min(r, w / 2, h / 2);
    hal.drawSvgPath(`M ${rr} 0 H ${w - rr} Q ${w} 0 ${w} ${rr} V ${h - rr} Q ${w} ${h} ${w - rr} ${h} H ${rr} Q 0 ${h} 0 ${h - rr} V ${rr} Q 0 0 ${rr} 0 Z`, {
      x,
      y: yAtas,
      color: warna(isi),
      ...(garis ? { borderColor: warna(garis), borderWidth: 0.75 } : {}),
    });
  };
  /** Potong teks per lebar (kata utuh; kata yang terlalu panjang dipotong per huruf). */
  const bungkus = (s: string, f: PDFFont, ukuran: number, lebar: number): string[] => {
    const hasil: string[] = [];
    for (const para of bersih(s).split("\n")) {
      let baris = "";
      for (const kata of para.split(" ")) {
        const coba = baris ? `${baris} ${kata}` : kata;
        if (ukur(f, coba, ukuran) <= lebar) {
          baris = coba;
          continue;
        }
        if (baris) hasil.push(baris);
        baris = "";
        let sisa = kata;
        while (ukur(f, sisa, ukuran) > lebar) {
          let n = sisa.length;
          while (n > 1 && ukur(f, sisa.slice(0, n), ukuran) > lebar) n--;
          hasil.push(sisa.slice(0, n));
          sisa = sisa.slice(n);
        }
        baris = sisa;
      }
      hasil.push(baris);
    }
    return hasil.length ? hasil : [""];
  };
  const potong = (s: string, f: PDFFont, ukuran: number, lebar: number): string => {
    let t = bersih(s);
    if (ukur(f, t, ukuran) <= lebar) return t;
    while (t.length > 1 && ukur(f, `${t}…`, ukuran) > lebar) t = t.slice(0, -1);
    return `${t}…`;
  };
  /** Halaman baru dengan kop kecil (logo + judul). */
  const halamanBaru = () => {
    hal = doc.addPage([W, H]);
    const tl = 18;
    hal.drawImage(logo, { x: M, y: H - M - tl + 4, width: (tl * aset.logoLebar) / aset.logoTinggi, height: tl });
    kanan(`Laporan Funnel Lead · ${nomor.label}`, W - M, H - M - 9, fS, 8.5, C.redup);
    hal.drawLine({ start: { x: M, y: H - M - 22 }, end: { x: W - M, y: H - M - 22 }, thickness: 0.75, color: warna(C.garis) });
    y = H - M - 40;
  };
  const ruang = (h: number) => {
    if (y - h < BAWAH) halamanBaru();
  };
  const pil = (s: string, x: number, yTengah: number, latar: Warna, warnaTeks: Warna, ukuran = 7.5) => {
    const t = bersih(s);
    const w = ukur(fS, t, ukuran) + 12;
    kotak(x, yTengah + 7, w, 14, 7, latar);
    hal.drawText(t, { x: x + 6, y: yTengah - 2.6, font: fS, size: ukuran, color: warna(warnaTeks) });
    return w;
  };
  const judulBagian = (s: string) => {
    ruang(40);
    y -= 8;
    teks(s, M, y - 13, fB, 13, C.biruTua);
    hal.drawRectangle({ x: M, y: y - 20, width: 28, height: 2.5, color: warna(C.hijau) });
    y -= 32;
  };

  // ----- Kop halaman pertama -----
  const tinggiLogo = 30;
  hal.drawImage(logo, { x: M, y: y - tinggiLogo, width: (tinggiLogo * aset.logoLebar) / aset.logoTinggi, height: tinggiLogo });
  kanan("By ChatGercep", W - M, y - 12, fB, 10, C.hijau);
  kanan("chatgercep.com", W - M, y - 25, fR, 8, C.redup);
  y -= tinggiLogo + 26;
  teks("Laporan Funnel Lead", M, y - 22, fB, 22, C.biruTua);
  y -= 40;
  teks(identitas(nomor), M, y - 11, fS, 11, C.teks);
  y -= 18;
  const labelPeriode = o.hari > 0 ? `${o.hari} hari terakhir (${tanggalWib(sejak)} – ${tanggalWib(Math.floor(Date.now() / 1000))})` : "Semua waktu";
  teks(`Lead masuk: ${labelPeriode}   ·   Tahap: ${o.tahap ? nama[o.tahap - 1] : "Semua"}   ·   Diekspor ${waktuWib(Math.floor(Date.now() / 1000))}`, M, y - 9, fR, 8.5, C.redup);
  y -= 26;

  // ----- Rekap per tahap (seperti kartu di layar) -----
  const sampai = sampaiTahap(rekap.per);
  const jarak = 8;
  const lebarKartu = (KONTEN - 3 * jarak) / 4;
  const tinggiKartu = 74;
  nama.forEach((n, i) => {
    const x = M + i * (lebarKartu + jarak);
    kotak(x, y, lebarKartu, tinggiKartu, 8, C.putih, C.garis);
    kotak(x + 10, y - 10, 14, 14, 3, C.tahap[i]);
    hal.drawText(String(i + 1), { x: x + 17 - ukur(fB, String(i + 1), 7.5) / 2, y: y - 20.5, font: fB, size: 7.5, color: warna(C.tahapTeks[i]) });
    teks(potong(n, fS, 8.5, lebarKartu - 40), x + 29, y - 20.5, fS, 8.5, C.redup);
    teks(rekap.per[i].toLocaleString("id-ID"), x + 10, y - 45, fB, 20, C.biruTua);
    const pct = persenDari(sampai[i], rekap.total);
    hal.drawRectangle({ x: x + 10, y: y - 55, width: lebarKartu - 20, height: 3, color: warna(C.abu) });
    if (pct) hal.drawRectangle({ x: x + 10, y: y - 55, width: ((lebarKartu - 20) * pct) / 100, height: 3, color: warna(i === 0 ? hex("#CBD5E1") : i === 1 ? hex("#F59E0B") : C.hijau) });
    teks(i === 0 ? `dari ${rekap.total.toLocaleString("id-ID")} lead` : `${sampai[i].toLocaleString("id-ID")} sampai tahap ini (${(pct ?? 0).toLocaleString("id-ID")}%)`, x + 10, y - 66, fR, 7, C.redup);
  });
  y -= tinggiKartu + 14;
  const konversi = persenDari(sampai[3], rekap.total);
  teks(`Total lead: ${rekap.total.toLocaleString("id-ID")}   ·   Konversi ke ${nama[3]}: ${(konversi ?? 0).toLocaleString("id-ID")}%`, M, y - 9, fS, 9, C.teks);
  y -= 22;
  if (bahan.kontakTerpotong || bahan.pesanTerpotong) {
    kotak(M, y, KONTEN, 26, 6, hex("#FFF7E6"));
    teks("PDF ini memuat 200 kontak terbaru dan 40 pesan terakhir per kontak supaya tetap ringan. Data lengkap: unduh versi Excel.", M + 10, y - 16.5, fR, 8, hex("#92400E"));
    y -= 36;
  }

  // ----- Daftar kontak -----
  judulBagian(`Daftar kontak (${bahan.kontak.length.toLocaleString("id-ID")})`);
  const kol = [
    { judul: "No", w: 26 },
    { judul: "Nama", w: 150 },
    { judul: "Telepon", w: 98 },
    { judul: "Tahap", w: 100 },
    { judul: "Minat", w: 50 },
    { judul: "Masuk", w: KONTEN - 26 - 150 - 98 - 100 - 50 },
  ];
  const kepalaTabel = () => {
    kotak(M, y, KONTEN, 20, 4, C.hijau);
    let x = M + 8;
    for (const k of kol) {
      teks(k.judul, x, y - 13.5, fB, 8, C.putih);
      x += k.w;
    }
    y -= 22;
  };
  if (!bahan.kontak.length) {
    teks("Belum ada lead pada periode ini.", M, y - 10, fR, 9, C.redup);
    y -= 20;
  } else kepalaTabel();
  bahan.kontak.forEach((k, i) => {
    if (y - 18 < BAWAH) {
      halamanBaru();
      kepalaTabel();
    }
    if (i % 2 === 1) hal.drawRectangle({ x: M, y: y - 18, width: KONTEN, height: 18, color: warna(C.zebra) });
    const tengah = y - 9;
    let x = M + 8;
    teks(String(i + 1), x, tengah - 3, fR, 8, C.redup);
    x += kol[0].w;
    teks(potong(k.nama || "Tanpa nama", fS, 8.5, kol[1].w - 10), x, tengah - 3, fS, 8.5, C.teks);
    x += kol[1].w;
    teks(telepon(k.telepon), x, tengah - 3, fR, 8, C.teks);
    x += kol[2].w;
    pil(potong(`${k.tahap}. ${nama[k.tahap - 1]}`, fS, 7.5, kol[3].w - 22), x, tengah, C.tahap[k.tahap - 1], C.tahapTeks[k.tahap - 1]);
    x += kol[3].w;
    if (k.minat !== null) teks(MINAT_LABEL[k.minat], x, tengah - 3, fS, 8, C.minat[k.minat]);
    x += kol[4].w;
    teks(k.pada[0] ? tanggalWib(k.pada[0]) : "", x, tengah - 3, fR, 8, C.teks);
    hal.drawLine({ start: { x: M, y: y - 18 }, end: { x: W - M, y: y - 18 }, thickness: 0.5, color: warna(C.garis) });
    y -= 18;
  });

  // ----- Riwayat chat per kontak -----
  // Kontak yang histori chat-nya sudah terhapus (disimpan 30 hari) tidak diulang satu per satu: cukup satu catatan.
  const adaChat = bahan.kontak.filter((k) => k.pesan.length);
  if (adaChat.length) {
    halamanBaru();
    judulBagian(`Riwayat chat (${adaChat.length.toLocaleString("id-ID")} kontak)`);
    const tanpa = bahan.kontak.length - adaChat.length;
    if (tanpa) {
      teks(`${tanpa.toLocaleString("id-ID")} kontak lain tidak ditampilkan di sini karena riwayat chat-nya sudah terhapus otomatis (disimpan 30 hari).`, M, y - 9, fR, 8, C.redup);
      y -= 22;
    }
  }
  const maksGelembung = 330;
  const ukuranPesan = 9;
  const tinggiBaris = 12.5;
  for (const k of adaChat) {
    ruang(120); // kartu kontak + gelembung pertamanya di halaman yang sama

    kotak(M, y, KONTEN, 34, 6, C.abu);
    teks(potong(k.nama || "Tanpa nama", fB, 10.5, 260), M + 12, y - 15, fB, 10.5, C.biruTua);
    teks(`${telepon(k.telepon)}${k.pada[0] ? `   ·   Masuk ${tanggalWib(k.pada[0])}` : ""}`, M + 12, y - 27, fR, 8, C.redup);
    const tahapTeks = `${k.tahap}. ${nama[k.tahap - 1]}`;
    const lebarPil = ukur(fS, bersih(tahapTeks), 7.5) + 12;
    pil(tahapTeks, W - M - 12 - lebarPil, y - 17, C.tahap[k.tahap - 1], C.tahapTeks[k.tahap - 1]);
    if (k.minat !== null) kanan(MINAT_LABEL[k.minat], W - M - 20 - lebarPil, y - 20, fS, 8, C.minat[k.minat]);
    y -= 44;
    for (const p of k.pesan) gelembung(p);
    y -= 8;
  }

  function gelembung(p: BarisPesan) {
    const kiri = p.peran === 0;
    let baris = bungkus(p.teks, fR, ukuranPesan, maksGelembung - 20);
    const lebarTeks = Math.max(...baris.map((b) => ukur(fR, b, ukuranPesan)), 40);
    const w = Math.min(maksGelembung, lebarTeks + 20);
    const x = kiri ? M : W - M - w;
    ruang(14 + tinggiBaris + 14);
    const label = `${PENGIRIM[p.peran] ?? ""} · ${waktuWib(p.waktu).replace(/ \d{4},?/, "")}`;
    if (kiri) teks(label, x + 2, y - 8, fS, 7, C.redup);
    else kanan(label, x + w - 2, y - 8, fS, 7, p.peran === 1 ? C.hijau : C.redup);
    y -= 12;
    while (baris.length) {
      const muat = Math.max(1, Math.floor((y - BAWAH - 14) / tinggiBaris));
      const ini = baris.slice(0, muat);
      baris = baris.slice(muat);
      const h = ini.length * tinggiBaris + 12;
      kotak(x, y, w, h, 8, C.gelembung[p.peran] ?? C.abu);
      ini.forEach((b, i) => hal.drawText(b, { x: x + 10, y: y - 6 - (i + 1) * tinggiBaris + 3, font: fR, size: ukuranPesan, color: warna(C.teks) }));
      y -= h + 6;
      if (baris.length) halamanBaru();
    }
  }

  // ----- Footer semua halaman: By ChatGercep + nomor halaman -----
  const halaman = doc.getPages();
  halaman.forEach((pg, i) => {
    pg.drawLine({ start: { x: M, y: 44 }, end: { x: W - M, y: 44 }, thickness: 0.75, color: warna(C.garis) });
    pg.drawText("By ChatGercep", { x: M, y: 30, font: fB, size: 8, color: warna(C.hijau) });
    pg.drawText(`·  ${bersih(judulDok)}`, { x: M + ukur(fB, "By ChatGercep", 8) + 5, y: 30, font: fR, size: 8, color: warna(C.redup) });
    const t = `Halaman ${i + 1} dari ${halaman.length}`;
    pg.drawText(t, { x: W - M - ukur(fR, t, 8), y: 30, font: fR, size: 8, color: warna(C.redup) });
  });
  return doc.save({ useObjectStreams: true });
}


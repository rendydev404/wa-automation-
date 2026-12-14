import "server-only";
import { type BerkasAlir, zipAlir } from "../zip-alir";

/**
 * Penulis Excel (.xlsx) kecil tanpa dependensi, khusus laporan bermerek ChatGercep: kop logo + judul + "By ChatGercep",
 * baris judul kolom hijau merek, baris data berselang warna, filter & baris judul terkunci, lebar kolom tetap, siap
 * cetak (mendatar, muat selebar kertas, footer "By ChatGercep · Halaman x dari y"). Baris dialirkan lewat zip-alir.ts,
 * jadi lembar berisi ratusan ribu baris tidak pernah utuh di memori.
 */

export type JenisKolom = "teks" | "tanggal" | "angka" | "persen" | "bungkus";
export interface Kolom {
  judul: string;
  /** Lebar dalam "karakter" Excel. */
  lebar: number;
  jenis?: JenisKolom;
}
/** Isi sel: teks, angka, tanggal (Date), kosong, atau dengan gaya khusus (lencana tahap/minat). */
export type Sel = string | number | Date | null | undefined | { v: string | number | null; gaya: GayaKhusus };
export type GayaKhusus = "tahap1" | "tahap2" | "tahap3" | "tahap4" | "panas" | "hangat" | "dingin" | "tebal";

export interface Lembar {
  nama: string;
  judul: string;
  /** Baris keterangan di bawah judul (nomor, periode, waktu ekspor). */
  info: string;
  kolom: Kolom[];
  baris: Iterable<Sel[]> | AsyncIterable<Sel[]>;
}

const HIJAU = "FF0AA878";
const BIRU_TUA = "FF0E1B3A";

// Indeks gaya sel (cellXfs di styles.xml). Urutan harus sama dengan XF di bawah.
const G = { biasa: 0, judul: 1, info: 2, kepala: 3, teks: 4, tanggal: 6, angka: 8, persen: 10, bungkus: 12, tahap1: 14, tahap2: 15, tahap3: 16, tahap4: 17, panas: 18, hangat: 19, dingin: 20, tebal: 21 } as const;
/** Gaya dasar per jenis kolom: indeks genap = baris biasa, +1 = baris berselang (zebra). */
const GAYA_JENIS: Record<JenisKolom, number> = { teks: G.teks, tanggal: G.tanggal, angka: G.angka, persen: G.persen, bungkus: G.bungkus };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="2"><numFmt numFmtId="164" formatCode="dd mmm yyyy hh:mm"/><numFmt numFmtId="165" formatCode="0.0%"/></numFmts>
<fonts count="9">
<font><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="16"/><color rgb="${BIRU_TUA}"/><name val="Calibri"/><family val="2"/></font>
<font><sz val="10"/><color rgb="FF6B7280"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="${HIJAU}"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FF1F2937"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFDC2626"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FFB45309"/><name val="Calibri"/><family val="2"/></font>
<font><b/><sz val="10"/><color rgb="FF64748B"/><name val="Calibri"/><family val="2"/></font>
</fonts>
<fills count="8">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="${HIJAU}"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFF2F8F5"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFEEF1F4"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFFFF3D6"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFDDF4EB"/></patternFill></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FFC8EEDD"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top/><bottom style="thin"><color rgb="FFE5E7EB"/></bottom><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="22">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="4" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="164" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top"/></xf>
<xf numFmtId="3" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="3" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="165" fontId="0" fillId="3" borderId="1" xfId="0" applyNumberFormat="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="0" fillId="3" borderId="1" xfId="0" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf>
<xf numFmtId="0" fontId="5" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="5" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="5" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="6" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="7" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="8" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
<xf numFmtId="0" fontId="5" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

/** Huruf kolom Excel: 0 -> A, 26 -> AA. */
export const hurufKolom = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : hurufKolom(Math.floor(i / 26) - 1) + String.fromCharCode(65 + (i % 26)));

/** Teks aman untuk XML: karakter kendali yang dilarang XML dibuang, & < > " di-escape. Maks 32.767 karakter per sel. */
export const xmlAman = (s: string): string =>
  s
    .slice(0, 32_767)
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, "")
    .replace(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** Date -> nomor seri tanggal Excel dalam WIB (hari sejak 30 Des 1899). */
const seriWib = (d: Date): number => (Math.round(d.getTime() / 1000) + 7 * 3600) / 86400 + 25569;

const BARIS_KEPALA = 6; // baris judul kolom; 1-2 logo, 3 judul, 4 info, 5 kosong

function sel(ref: string, x: Sel, jenis: JenisKolom, zebra: boolean): string {
  if (x === null || x === undefined || x === "") return "";
  const dasar = GAYA_JENIS[jenis] + (zebra ? 1 : 0);
  if (typeof x === "object" && !(x instanceof Date)) {
    if (x.v === null || x.v === "") return "";
    const s = G[x.gaya];
    return typeof x.v === "number" ? `<c r="${ref}" s="${s}"><v>${x.v}</v></c>` : `<c r="${ref}" s="${s}" t="inlineStr"><is><t xml:space="preserve">${xmlAman(x.v)}</t></is></c>`;
  }
  if (x instanceof Date) return `<c r="${ref}" s="${dasar}"><v>${seriWib(x).toFixed(8)}</v></c>`;
  if (typeof x === "number") return Number.isFinite(x) ? `<c r="${ref}" s="${dasar}"><v>${x}</v></c>` : "";
  return `<c r="${ref}" s="${dasar}" t="inlineStr"><is><t xml:space="preserve">${xmlAman(x)}</t></is></c>`;
}

const teksSel = (ref: string, s: string, gaya: number): string => `<c r="${ref}" s="${gaya}" t="inlineStr"><is><t xml:space="preserve">${xmlAman(s)}</t></is></c>`;

/** Isi satu lembar kerja, dialirkan per 500 baris. */
async function* xmlLembar(l: Lembar): AsyncGenerator<string> {
  const akhirKolom = hurufKolom(l.kolom.length - 1);
  yield `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheetPr><pageSetUpPr fitToPage="1"/></sheetPr>
<sheetViews><sheetView workbookViewId="0" showGridLines="0"><pane ySplit="${BARIS_KEPALA}" topLeftCell="A${BARIS_KEPALA + 1}" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A${BARIS_KEPALA + 1}" sqref="A${BARIS_KEPALA + 1}"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="18" customHeight="1"/>
<cols>${l.kolom.map((k, i) => `<col min="${i + 1}" max="${i + 1}" width="${k.lebar}" customWidth="1"/>`).join("")}</cols>
<sheetData>
<row r="1" ht="24" customHeight="1"/><row r="2" ht="24" customHeight="1"/>
<row r="3" ht="26" customHeight="1">${teksSel("A3", l.judul, G.judul)}</row>
<row r="4">${teksSel("A4", l.info, G.info)}</row>
<row r="${BARIS_KEPALA}" ht="24" customHeight="1">${l.kolom.map((k, i) => teksSel(`${hurufKolom(i)}${BARIS_KEPALA}`, k.judul, G.kepala)).join("")}</row>
`;
  let r = BARIS_KEPALA;
  let buf: string[] = [];
  for await (const baris of l.baris) {
    r += 1;
    const zebra = (r - BARIS_KEPALA) % 2 === 0;
    buf.push(`<row r="${r}">${baris.map((x, i) => sel(`${hurufKolom(i)}${r}`, x, l.kolom[i]?.jenis ?? "teks", zebra)).join("")}</row>\n`);
    if (buf.length >= 500) {
      yield buf.join("");
      buf = [];
    }
  }
  if (buf.length) yield buf.join("");
  const ujung = Math.max(r, BARIS_KEPALA + 1);
  yield `</sheetData>
<autoFilter ref="A${BARIS_KEPALA}:${akhirKolom}${ujung}"/>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.6" header="0.3" footer="0.3"/>
<pageSetup paperSize="9" orientation="landscape" fitToWidth="1" fitToHeight="0"/>
<headerFooter><oddFooter>&amp;L&amp;"Calibri,Bold"&amp;K0AA878By ChatGercep&amp;"Calibri,Regular"&amp;K6B7280 · chatgercep.com&amp;R&amp;K6B7280Halaman &amp;P dari &amp;N</oddFooter></headerFooter>
<drawing r:id="rId1"/>
</worksheet>`;
}

/** Gambar logo di pojok kiri atas lembar (oneCellAnchor A1, ukuran tetap). */
const drawingXml = (lebarPx: number, tinggiPx: number): string => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<xdr:oneCellAnchor><xdr:from><xdr:col>0</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>76200</xdr:rowOff></xdr:from>
<xdr:ext cx="${lebarPx * 9525}" cy="${tinggiPx * 9525}"/>
<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo ChatGercep" descr="ChatGercep"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>
<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>
<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${lebarPx * 9525}" cy="${tinggiPx * 9525}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>
<xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`;

/**
 * Buku kerja Excel bermerek ChatGercep, dialirkan sebagai potongan biner ZIP. `logo` = PNG (ditampilkan ±170 x 45 px
 * di tiap lembar).
 */
export function bukuExcel(lembar: Lembar[], logo: { png: Buffer; lebar: number; tinggi: number }, judulDokumen: string): AsyncGenerator<Buffer> {
  const tinggiTampil = 45;
  const lebarTampil = Math.round((logo.lebar * tinggiTampil) / logo.tinggi);
  const n = lembar.length;
  const idx = Array.from({ length: n }, (_, i) => i + 1);
  const berkas: BerkasAlir[] = [
    {
      nama: "[Content_Types].xml",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Default Extension="png" ContentType="image/png"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
${idx.map((i) => `<Override PartName="/xl/worksheets/sheet${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/drawings/drawing${i}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join("\n")}
</Types>`),
    },
    {
      nama: "_rels/.rels",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`),
    },
    {
      nama: "docProps/core.xml",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${xmlAman(judulDokumen)}</dc:title><dc:creator>ChatGercep</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${new Date().toISOString().slice(0, 19)}Z</dcterms:created>
</cp:coreProperties>`),
    },
    {
      nama: "docProps/app.xml",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>ChatGercep</Application><Company>ChatGercep</Company></Properties>`),
    },
    {
      nama: "xl/workbook.xml",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView activeTab="0"/></bookViews>
<sheets>${lembar.map((l, i) => `<sheet name="${xmlAman(l.nama.replace(/[\\/?*[\]:]/g, " ").slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")}</sheets>
<definedNames>${lembar.map((l, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${xmlAman(l.nama.replace(/'/g, "''").slice(0, 31))}'!$A$${BARIS_KEPALA}:$${hurufKolom(l.kolom.length - 1)}$${BARIS_KEPALA}</definedName><definedName name="_xlnm.Print_Titles" localSheetId="${i}">'${xmlAman(l.nama.replace(/'/g, "''").slice(0, 31))}'!$${BARIS_KEPALA}:$${BARIS_KEPALA}</definedName>`).join("")}</definedNames>
</workbook>`),
    },
    {
      nama: "xl/_rels/workbook.xml.rels",
      isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${idx.map((i) => `<Relationship Id="rId${i}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i}.xml"/>`).join("\n")}
<Relationship Id="rId${n + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`),
    },
    { nama: "xl/styles.xml", isi: Buffer.from(STYLES) },
    { nama: "xl/media/logo.png", isi: logo.png },
    ...idx.flatMap((i) => [
      { nama: `xl/drawings/drawing${i}.xml`, isi: Buffer.from(drawingXml(lebarTampil, tinggiTampil)) },
      {
        nama: `xl/drawings/_rels/drawing${i}.xml.rels`,
        isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/logo.png"/></Relationships>`),
      },
      {
        nama: `xl/worksheets/_rels/sheet${i}.xml.rels`,
        isi: Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/drawing" Target="../drawings/drawing${i}.xml"/></Relationships>`),
      },
    ]),
    // Lembar kerja terakhir: isinya dialirkan dari database.
    ...lembar.map((l, i) => ({ nama: `xl/worksheets/sheet${i + 1}.xml`, isi: xmlLembar(l) })),
  ];
  return zipAlir(berkas);
}

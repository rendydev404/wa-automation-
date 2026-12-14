import "server-only";
import { once } from "node:events";
import { createDeflateRaw } from "node:zlib";

/**
 * ZIP yang dialirkan: isi tiap berkas dikompres sambil dibaca (DEFLATE + data descriptor), jadi berkas besar (mis. Excel
 * berisi ratusan ribu baris chat) tidak pernah utuh di memori. Tanpa ZIP64: tiap berkas & totalnya < 4 GB.
 */

export interface BerkasAlir {
  nama: string;
  /** Isi berkas: sekaligus, atau potongan demi potongan (teks UTF-8 / biner). */
  isi: Buffer | Iterable<string | Buffer> | AsyncIterable<string | Buffer>;
}

/** CRC-32 berjalan: crc32(a + b) = lanjutCrc(crc32(a), b); mulai dari 0. */
function lanjutCrc(crc: number, b: Buffer): number {
  let c = (crc ^ 0xffffffff) >>> 0;
  for (let i = 0; i < b.length; i++) c = TABEL[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const TABEL = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

export async function* zipAlir(berkas: Iterable<BerkasAlir>, waktu = new Date()): AsyncGenerator<Buffer> {
  const dosWaktu = ((waktu.getHours() << 11) | (waktu.getMinutes() << 5) | (waktu.getSeconds() >> 1)) & 0xffff;
  const dosTanggal = (((waktu.getFullYear() - 1980) << 9) | ((waktu.getMonth() + 1) << 5) | waktu.getDate()) & 0xffff;
  const pusat: Buffer[] = [];
  let posisi = 0;
  let jumlah = 0;
  for (const f of berkas) {
    const nama = Buffer.from(f.nama, "utf8");
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(0x0808, 6); // nama UTF-8 + CRC & ukuran di data descriptor sesudah isi
    h.writeUInt16LE(8, 8); // deflate
    h.writeUInt16LE(dosWaktu, 10);
    h.writeUInt16LE(dosTanggal, 12);
    h.writeUInt16LE(nama.length, 26);
    yield Buffer.concat([h, nama]);

    const def = createDeflateRaw({ level: 6 });
    const keluar: Buffer[] = [];
    let padat = 0;
    def.on("data", (b: Buffer) => {
      keluar.push(b);
      padat += b.length;
    });
    const selesai = once(def, "end");
    let crc = 0;
    let mentah = 0;
    const sumber = Buffer.isBuffer(f.isi) ? [f.isi] : f.isi;
    for await (const p of sumber) {
      const b = typeof p === "string" ? Buffer.from(p, "utf8") : p;
      if (!b.length) continue;
      crc = lanjutCrc(crc, b);
      mentah += b.length;
      if (!def.write(b)) await once(def, "drain");
      if (keluar.length) yield Buffer.concat(keluar.splice(0));
    }
    def.end();
    await selesai;
    if (keluar.length) yield Buffer.concat(keluar.splice(0));
    const c32 = crc;
    const d = Buffer.alloc(16);
    d.writeUInt32LE(0x08074b50, 0);
    d.writeUInt32LE(c32, 4);
    d.writeUInt32LE(padat, 8);
    d.writeUInt32LE(mentah, 12);
    yield d;

    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(0x0808, 8);
    c.writeUInt16LE(8, 10);
    c.writeUInt16LE(dosWaktu, 12);
    c.writeUInt16LE(dosTanggal, 14);
    c.writeUInt32LE(c32, 16);
    c.writeUInt32LE(padat, 20);
    c.writeUInt32LE(mentah, 24);
    c.writeUInt16LE(nama.length, 28);
    c.writeUInt32LE(posisi, 42);
    pusat.push(c, nama);
    posisi += h.length + nama.length + padat + d.length;
    jumlah += 1;
  }
  const ukuranPusat = pusat.reduce((n, b) => n + b.length, 0);
  const akhir = Buffer.alloc(22);
  akhir.writeUInt32LE(0x06054b50, 0);
  akhir.writeUInt16LE(jumlah, 8);
  akhir.writeUInt16LE(jumlah, 10);
  akhir.writeUInt32LE(ukuranPusat, 12);
  akhir.writeUInt32LE(posisi, 16);
  yield Buffer.concat([...pusat, akhir]);
}

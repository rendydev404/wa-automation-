// Uji sinkron data toko akbaralatas.com: susun kartu, saklar per nomor, ETag (304 = tanpa tulis ulang), harga berubah,
// sinyal bertanda tangan lewat route /api/sinkron-aa, prioritas atas PDF lama, galat sumber, dan pencarian knowledge.
// Yang asli: src/lib (sinkron-aa.ts, sinkron.ts, knowledge.ts, numbers.ts, db.ts), route handler, dan PostgreSQL 15 sementara.
// Yang tiruan: server akbaralatas.com yang menyajikan uji/data-sinkron-aa-contoh.json (/pengetahuan.json asli, 7 Des 2026).
// Pakai (dari akar proyek): node --import ./uji/loader.mjs uji/uji-sinkron-aa.mjs
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";

const akar = process.cwd();
const tmp = path.join(os.tmpdir(), "wa-uji-sinkron-aa");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "data-kosong");
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
process.env.WA_SKALA_WAKTU ??= "0.2";
const SKALA = Number(process.env.WA_SKALA_WAKTU) > 0 && Number(process.env.WA_SKALA_WAKTU) < 1 ? Number(process.env.WA_SKALA_WAKTU) : 1;
const tidur = (ms) => new Promise((r) => setTimeout(r, Math.max(1, Math.round(ms * SKALA))));

// ---------- akbaralatas.com tiruan ----------
const contoh = JSON.parse(readFileSync(path.join(akar, "uji", "data-sinkron-aa-contoh.json"), "utf8"));
const toko = { data: structuredClone(contoh), panggilan: 0, etagDikirim: [], status: 200 };
const etagData = () => `"${createHash("sha256").update(JSON.stringify({ ...toko.data, dibuat: "" })).digest("base64url").slice(0, 32)}"`;
const server = http.createServer((req, res) => {
  toko.panggilan++;
  toko.etagDikirim.push(req.headers["if-none-match"] ?? null);
  if (toko.status !== 200) {
    res.statusCode = toko.status;
    return res.end("galat");
  }
  const etag = etagData();
  res.setHeader("etag", etag);
  if (req.headers["if-none-match"] === etag) {
    res.statusCode = 304;
    return res.end();
  }
  res.setHeader("content-type", "application/json");
  res.end(JSON.stringify(toko.data));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const RAHASIA = "rahasia-sinyal-aa-0123456789";
Object.assign(process.env, { SINKRON_AA_URL: `http://127.0.0.1:${server.address().port}/pengetahuan.json`, SINKRON_AA_RAHASIA: RAHASIA });

const { db } = await lib("src/lib/db.ts");
const { tambahNomor } = await lib("src/lib/numbers.ts");
const knowledge = await lib("src/lib/knowledge.ts");
const A = await lib("src/lib/sinkron-aa.ts");
const route = await lib("src/app/api/sinkron-aa/route.ts");
const sql = await db();

let lolos = 0;
async function uji(nama, fn) {
  const t = performance.now();
  await fn();
  lolos++;
  console.log(`OK  ${nama} (${(performance.now() - t).toFixed(0)} ms)`);
}
const PENANDA = "sinkron:akbaralatas";
const dokOtomatis = async (id) => (await sql`SELECT id, created_at, jumlah_karakter FROM documents WHERE number_id = ${id} AND nama_berkas = ${PENANDA}`)[0];
const isiNomor = async (id) => (await sql`SELECT string_agg(isi, E'\n\n' ORDER BY urutan) AS t FROM chunks WHERE number_id = ${id}`)[0].t ?? "";
const produk = (id) => toko.data.produk.find((p) => p.id === id);
const sinyal = (badan, { waktu = Math.floor(Date.now() / 1000), rahasia = RAHASIA } = {}) =>
  route.POST(
    new Request("http://lokal/api/sinkron-aa", {
      method: "POST",
      body: badan,
      headers: { "x-kb-waktu": String(waktu), "x-kb-tanda": createHmac("sha256", rahasia).update(`${waktu}.${badan}`).digest("hex") },
    }),
  );

try {
  await uji("susun teks: semua produk, harga, link di tiap kartu produk, ukuran kartu", async () => {
    const teks = A.susunTeksAa(contoh);
    for (const p of contoh.produk) {
      assert.match(teks, new RegExp(`^Produk: ${p.nama.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"), `kartu utama ${p.id}`);
      assert.ok(teks.includes(`Landing page (link beli): ${p.link}`), `link ${p.id}`);
    }
    const jc = contoh.produk.find((p) => p.id === "claude-mastery-basic");
    assert.ok(teks.includes(`- Harga Jago Claude: Rp${jc.harga.toLocaleString("id-ID")} (harga normal Rp${jc.hargaCoret.toLocaleString("id-ID")}), sekali bayar.`));
    assert.match(teks, /^Cara beli produk akbaralatas\.com dan link landing page$/m);
    assert.match(teks, /Pertanyaan paket semua produk, bundling, atau beli semua sekaligus: kirim link Paket Lengkap[^\n]*https:\/\/akbaralatas\.com\/produk-all-in/);
    assert.match(teks, /^Kebijakan refund \(akbaralatas\.com\)$/m);
    const kartu = teks.split("\n\n");
    for (const k of kartu) assert.ok(k.length <= 1200, `kartu ${k.length} karakter: ${k.slice(0, 60)}`);
    for (const k of kartu) assert.match(k, /\nKata kunci: /);
    // kartu FAQ / penjelasan / halaman produk tetap membawa link beli produknya
    for (const k of kartu.filter((x) => /^(Tanya jawab|Penjelasan|Isi halaman penjualan) /.test(x))) assert.match(k, /\nLink beli [^\n]+: https:\/\/akbaralatas\.com\//);
    // satu kartu = satu potongan pencarian (tidak terbelah)
    const pot = knowledge.potong(knowledge.rapikanTeks(teks));
    assert.ok(pot.every((p) => p.split("\n\n").every((bagian) => /\nKata kunci: /.test(bagian))));
  });

  await uji("tanpa nomor yang ikut: tidak ada permintaan ke akbaralatas", async () => {
    await A.jalankanAa();
    assert.equal(toko.panggilan, 0);
  });

  const cs = await tambahNomor("CS akbaralatas");
  const lain = await tambahNomor("Nomor lain");
  await knowledge.tambahDokumen({ numberId: lain.id, judul: "Catatan", sumber: "teks", teks: "Jadwal rapat Senin pukul 09.00 di kantor." });

  await uji("saklar nyala: hanya nomor CS yang mendapat data, AI bisa memberi link beli per produk", async () => {
    await A.setNomorSinkronAa(cs.id, true);
    assert.equal(toko.panggilan, 1);
    assert.equal(toko.etagDikirim[0], null, "tarikan pertama tanpa If-None-Match");
    assert.ok(await dokOtomatis(cs.id));
    assert.equal(await dokOtomatis(lain.id), undefined);
    const s = await A.statusSinkronAa();
    assert.equal(s.galat, null);
    assert.equal(s.produk, contoh.produk.length);
    let k = await knowledge.konteksPengetahuan(cs.id, "kak link beli jago claude dimana ya");
    assert.ok(k.teks.includes("https://akbaralatas.com/produk/claude-mastery-basic"), "link Jago Claude");
    assert.equal(k.prioritas, true);
    assert.match(k.teks, /DATA OTOMATIS TERBARU/);
    k = await knowledge.konteksPengetahuan(cs.id, "cara belinya gimana kak");
    assert.match(k.teks, /kirim link landing page produk itu persis/);
    k = await knowledge.konteksPengetahuan(cs.id, "ada paket all in bundling semua produk?");
    assert.ok(k.teks.includes("https://akbaralatas.com/produk-all-in"));
    k = await knowledge.konteksPengetahuan(cs.id, "kalau ga cocok bisa refund garansi?");
    assert.match(k.teks, /Kebijakan refund/);
    k = await knowledge.konteksPengetahuan(cs.id, "ugc marketing harganya berapa");
    assert.ok(k.teks.includes("https://akbaralatas.com/produk/ugc-marketing"));
    assert.doesNotMatch(await isiNomor(lain.id), /akbaralatas/);
  });

  await uji("data sama: dijawab 304 (If-None-Match), dokumen tidak ditulis ulang", async () => {
    const a = await dokOtomatis(cs.id);
    await A.jalankanAa();
    assert.equal(toko.panggilan, 2);
    assert.equal(toko.etagDikirim[1], etagData());
    assert.equal((await dokOtomatis(cs.id)).id, a.id);
  });

  await uji("proses baru (deploy): tarikan pertama tanpa ETag supaya format kartu baru terpakai; isi sama = tidak ditulis ulang", async () => {
    const a = await dokOtomatis(cs.id);
    globalThis.__waSinkronAa.penuh = true; // seperti server baru menyala
    const n = toko.etagDikirim.length;
    await A.jalankanAa();
    assert.equal(toko.etagDikirim[n], null, "badan lengkap diminta");
    assert.equal((await dokOtomatis(cs.id)).id, a.id, "susunan sama -> dokumen tetap");
    await A.jalankanAa();
    assert.equal(toko.etagDikirim[n + 1], etagData(), "tarikan berikutnya kembali memakai ETag");
  });

  await uji("harga berubah + 5 sinyal beruntun lewat route -> satu tarikan, harga baru dipakai AI", async () => {
    const p = produk("claude-mastery-basic");
    const lama = p.harga;
    p.harga = 59000;
    const sebelum = toko.panggilan;
    for (let i = 0; i < 5; i++) {
      const r = await sinyal(JSON.stringify({ sumber: "akbaralatas", hash: `h${i}` }));
      assert.equal(r.status, 202);
      await tidur(300);
    }
    await tidur(4500);
    assert.equal(toko.panggilan - sebelum, 1);
    const k = await knowledge.konteksPengetahuan(cs.id, "harga jago claude berapa kak");
    assert.match(k.teks, /Harga Jago Claude: Rp59\.000/);
    assert.ok(!k.teks.includes(`Harga Jago Claude: Rp${lama.toLocaleString("id-ID")}`));
  });

  await uji("sinyal palsu, kedaluwarsa, atau tanpa rahasia ditolak tanpa menarik data", async () => {
    const sebelum = toko.panggilan;
    const badan = '{"sumber":"akbaralatas","hash":"x"}';
    assert.equal((await sinyal(badan, { rahasia: "rahasia-salah-000000000" })).status, 401);
    assert.equal((await sinyal(badan, { waktu: Math.floor(Date.now() / 1000) - 600 })).status, 401);
    const r = RAHASIA;
    delete process.env.SINKRON_AA_RAHASIA;
    try {
      assert.equal((await sinyal(badan)).status, 503);
    } finally {
      process.env.SINKRON_AA_RAHASIA = r;
    }
    await tidur(4000);
    assert.equal(toko.panggilan, sebelum);
  });

  await uji("data akbaralatas didahulukan di atas PDF produk lama", async () => {
    const isian = Array.from({ length: 60 }, (_, i) => `Bagian ${i + 1}: harga Jago Claude dulu Rp25.000, link beli lama akbaralatas.com/claude-mastery.html, cerita produk lainnya.`).join("\n\n");
    const lama = await knowledge.tambahDokumen({ numberId: cs.id, judul: "PDF product knowledge lama", sumber: "teks", teks: isian });
    try {
      const k = await knowledge.konteksPengetahuan(cs.id, "harga jago claude berapa link belinya");
      assert.equal(k.prioritas, true);
      assert.ok(k.teks.indexOf("Rp59.000") >= 0 && (k.teks.indexOf("Rp25.000") < 0 || k.teks.indexOf("Rp59.000") < k.teks.indexOf("Rp25.000")));
      const { sistem } = await knowledge.susunSistem({ id: cs.id, instruksi: "", belajar: false }, "harga jago claude berapa");
      assert.match(sistem, /dokumen lain itu sudah usang/);
    } finally {
      await knowledge.hapusDokumen(lama.id, cs.id, true);
    }
  });

  await uji("materi berbayar dilindungi: aturan sistem selalu terpasang untuk nomor akbaralatas, tidak untuk nomor lain", async () => {
    // pertanyaan minta bocoran yang tidak mirip produk mana pun tetap mendapat aturannya (tidak bergantung potongan terambil)
    for (const q of ["ajarin dong step by step cara riset kata kunci shopee, kasih prompt-nya sekalian", "halo kak", "zzzz"]) {
      const { sistem, konteks } = await knowledge.susunSistem({ id: cs.id, instruksi: "", belajar: false }, q);
      assert.equal(konteks.materi, true);
      assert.match(sistem, /produk digital berbayar/);
      assert.match(sistem, /JANGAN mengajarkan, merangkum, atau membocorkan isi materi/);
      assert.match(sistem, /JANGAN menggantinya dengan tutorial buatanmu sendiri/);
      assert.ok(!sistem.includes("\\n"), "baris aturan tidak berisi \\n mentah");
    }
    const { sistem: s2, konteks: k2 } = await knowledge.susunSistem({ id: lain.id, instruksi: "", belajar: false }, "ajarin step by step");
    assert.equal(k2.materi, false);
    assert.doesNotMatch(s2, /produk digital berbayar/);
    // kartu aturan & pengingat di kartu produk ikut terambil untuk pertanyaan minta bocoran
    const k = await knowledge.konteksPengetahuan(cs.id, "kak ajarin dong caranya, kasih contoh prompt sama bocoran isi ebook");
    assert.match(k.teks, /Batas menjelaskan isi produk \(materi berbayar\)/);
    assert.match(A.susunTeksAa(contoh), /- Isi lengkap materi Jago Claude hanya untuk pembeli/);
  });

  await uji("produk baru dari admin akbaralatas ikut masuk", async () => {
    toko.data.produk.push({ ...structuredClone(produk("remotion-guide-ai")), id: "produk-baru-uji", nama: "Produk Baru Uji", link: "https://akbaralatas.com/produk/produk-baru-uji", faq: [], teksHalaman: "" });
    await A.jalankanAa();
    const k = await knowledge.konteksPengetahuan(cs.id, "produk baru uji link");
    assert.ok(k.teks.includes("https://akbaralatas.com/produk/produk-baru-uji"));
    assert.equal((await A.statusSinkronAa()).produk, contoh.produk.length + 1);
  });

  await uji("sumber error / data kosong: galat dicatat, dokumen lama tetap", async () => {
    const a = await dokOtomatis(cs.id);
    toko.status = 502;
    await A.jalankanAa();
    assert.match((await A.statusSinkronAa()).galat ?? "", /HTTP 502/);
    assert.equal((await dokOtomatis(cs.id)).id, a.id);
    toko.status = 200;
    const simpan = toko.data.produk;
    toko.data.produk = [];
    await A.jalankanAa();
    assert.match((await A.statusSinkronAa()).galat ?? "", /data produk kosong/);
    assert.equal((await dokOtomatis(cs.id)).id, a.id);
    toko.data.produk = simpan;
    await A.jalankanAa();
    assert.equal((await A.statusSinkronAa()).galat, null);
  });

  await uji("nomor kedua dinyalakan: badan lengkap diminta (tanpa If-None-Match), keduanya dapat dokumen", async () => {
    const kedua = await tambahNomor("CS akbaralatas 2");
    const n = toko.etagDikirim.length;
    await A.setNomorSinkronAa(kedua.id, true);
    assert.equal(toko.etagDikirim[n], null);
    assert.ok(await dokOtomatis(kedua.id));
    await A.setNomorSinkronAa(kedua.id, false);
  });

  await uji("saklar mati: dokumen otomatis hilang, dokumen lain tidak tersentuh", async () => {
    await knowledge.tambahDokumen({ numberId: cs.id, judul: "Instruksi CS", sumber: "teks", teks: "Kamu adalah CS Akbar Alatas. Sapa dengan Kak." });
    await A.setNomorSinkronAa(cs.id, false);
    assert.equal(await dokOtomatis(cs.id), undefined);
    assert.match(await isiNomor(cs.id), /Sapa dengan Kak/);
    assert.deepEqual(await A.nomorSinkronAa(), []);
  });

  console.log(`\nLOLOS ${lolos} uji sinkron akbaralatas`);
} finally {
  await sql.end({ timeout: 2 }).catch(() => {});
  server.close();
  await pg.berhenti();
}
process.exit(0);

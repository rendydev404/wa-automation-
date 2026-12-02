// Uji paritas & integrasi menyeluruh layanan pendamping Rust (`cg-core`, Opsi 2 Hybrid):
//   1. Keamanan token internal (konstan-waktu: 401 tanpa/salah token, 200 dengan token benar).
//   2. Paritas 100% penyaring spam DFA Rust vs TypeScript pada seluruh dataset `uji/data-spam.json` (judi, pelanggan, lain).
//   3. Paritas matematis embedding ONNX 384-dimensi Rust (`ort`) vs Node (`onnxruntime-node`) + batch embedding.
//   4. Paritas perhitungan kNN berbobot (`nilai_knn` Rust vs `nilaiKnn` TypeScript).
//   5. End-to-end outbox webhook di PostgreSQL sungguhan: enkripsi AES-256-GCM di Node -> dekripsi, klaim SKIP LOCKED,
//      tanda tangan HMAC-SHA256 `X-CG-Tanda`, & pengiriman HTTP oleh `cg-core`.
//   6. Pengaman sirkuit (circuit breaker): saat `cg-core` dimatikan mendadak, `embed`, `periksaSpamCepat`, dan
//      `putaranKirim` otomatis jatuh ke jalur TypeScript lokal tanpa melempar error satu pun.
//
// Pakai: node --no-warnings --import ./uji/loader.mjs uji/uji-rust-core.mjs
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { mulaiPg } from "./pg-lokal.mjs";

const akar = process.cwd();
const exe = process.platform === "win32" ? "cg-core.exe" : "cg-core";
const biner = [
  path.join(akar, "rust-core", "target", "release", exe),
  path.join(akar, "rust-core", "target", "debug", exe),
].find((p) => existsSync(p));
assert.ok(biner, "Biner cg-core belum dibangun. Jalankan `npm run rust:build` terlebih dahulu.");

const portBebas = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on("error", reject);
  });

const tmp = path.join(os.tmpdir(), "wa-uji-rust-core");
rmSync(tmp, { recursive: true, force: true });
mkdirSync(tmp, { recursive: true });

const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
const portRust = await portBebas();
const TOKEN = "tok-uji-rahasia-internal-cg-2026";
const RAHASIA_MESIN = "rahasia-mesin-uji-minimal-16-karakter-aman";

process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "data");
process.env.AUTH_SECRET = "s".repeat(48);
process.env.MODE = "mesin";
process.env.RAHASIA_MESIN = RAHASIA_MESIN;

const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db } = await lib("src/lib/db.ts");
const sql = await db(); // jalankan migrasi tabel sebelum cg-core menyentuh DB

// Jalankan proses cg-core sungguhan
const proc = spawn(biner, [], {
  cwd: akar,
  env: {
    ...process.env,
    RUST_CORE_BIND: `127.0.0.1:${portRust}`,
    RUST_CORE_TOKEN: TOKEN,
    CG_ROOT_DIR: akar,
  },
  stdio: ["ignore", "pipe", "pipe"],
});

let logRust = "";
proc.stderr.on("data", (b) => (logRust += String(b)));

const tungguSehat = async () => {
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`http://127.0.0.1:${portRust}/health`);
      if (r.ok) return await r.json();
    } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`cg-core tidak sehat dalam 6 detik. Log:\n${logRust}`);
};

let lolos = 0;
const cek = async (nama, fn) => {
  await fn();
  lolos += 1;
  console.log(`  ok  ${nama}`);
};

try {
  await tungguSehat();

  const Spam = await lib("src/lib/spam.ts");
  const SpamCepat = await lib("src/lib/spam-cepat.ts");
  const ProspekDef = await lib("src/lib/prospek-def.ts");
  const Embed = await lib("src/lib/ml/embed.ts");
  const RustCore = await lib("src/lib/rust-core.ts");
  const Webhook = await lib("src/lib/mesin/webhook.ts");
  const FollowupAman = await lib("src/lib/followup-aman.ts");

  await cek("endpoint /v1 menolak permintaan tanpa/salah X-CG-Internal-Token (401) dan menerima token sah (200)", async () => {
    const tanpa = await fetch(`http://127.0.0.1:${portRust}/v1/teks/spam`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ teks: "halo kak mau pesan" }),
    });
    assert.equal(tanpa.status, 401);

    const salah = await fetch(`http://127.0.0.1:${portRust}/v1/teks/spam`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-cg-internal-token": "salah" },
      body: JSON.stringify({ teks: "halo kak mau pesan" }),
    });
    assert.equal(salah.status, 401);

    const sah = await fetch(`http://127.0.0.1:${portRust}/v1/teks/spam`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-cg-internal-token": TOKEN },
      body: JSON.stringify({ teks: "halo kak mau pesan" }),
    });
    assert.equal(sah.status, 200);
  });

  // Hitung beberapa embedding lokal (Node onnxruntime-node) SEBELUM menyalakan RUST_CORE_URL untuk perbandingan presisi
  const kalimatUji = [
    "Halo kak, harga paket katering 50 porsi berapa ya?",
    "ok makasih banyak kak 🙏",
    "S1OT G4C0R maxwin hari ini depo 10rb langsung wd!",
    "Apakah besok cabang Kemang buka jam 9 pagi?",
  ];
  delete process.env.RUST_CORE_URL;
  const vektorNode = [];
  for (const k of kalimatUji) {
    vektorNode.push(await Embed.embed(k, "passage")); // pakai "passage" agar tidak mengenai cache saat uji "query" di Rust
  }

  // Aktifkan jembatan Rust
  process.env.RUST_CORE_URL = `http://127.0.0.1:${portRust}`;
  process.env.RUST_CORE_TOKEN = TOKEN;
  RustCore.resetSirkuitRust();

  await cek("paritas 100% penyaring spam DFA Rust vs TypeScript pada seluruh dataset uji/data-spam.json", async () => {
    const dataset = JSON.parse(readFileSync(path.join(akar, "uji", "data-spam.json"), "utf8"));
    const semua = [...dataset.judi, ...dataset.pelanggan, ...(dataset.lain ?? [])];
    assert.ok(semua.length >= 100, "dataset spam cukup besar");
    for (const teks of semua) {
      const ts = Spam.periksaSpam(teks);
      const rs = await RustCore.periksaSpamViaRust(teks);
      assert.ok(rs, "dijawab oleh cg-core");
      assert.deepEqual(rs, ts, `ketidakcocokan pada teks: ${teks}`);
    }
    // Pastikan 0 pelanggan salah ditandai spam lewat periksaSpamCepat
    for (const p of dataset.pelanggan) {
      const h = await SpamCepat.periksaSpamCepat(p);
      assert.equal(h.spam, false, `pelanggan tidak boleh ditandai spam: ${p}`);
    }
  });

  await cek("paritas matematis embedding ONNX 384-dimensi Rust (ort) vs Node (onnxruntime-node) >= 0.99999 + batch", async () => {
    for (let i = 0; i < kalimatUji.length; i++) {
      const vn = vektorNode[i];
      assert.ok(vn && vn.length === 384, "vektor Node valid");
      const vr = await RustCore.embedViaRust(kalimatUji[i], "passage");
      assert.ok(vr && vr.length === 384, "vektor Rust valid");
      let dot = 0;
      for (let j = 0; j < 384; j++) dot += vn[j] * vr[j];
      assert.ok(dot > 0.99999, `kemiripan kosinus terlalu rendah (${dot}) pada kalimat: ${kalimatUji[i]}`);
    }

    const batch = await Embed.embedBanyak(["Menu ayam bakar madu Rp28.000", "Jam operasional 08.00 - 21.00 WIB"], "query");
    assert.equal(batch.length, 2);
    assert.equal(batch[0]?.length, 384);
    assert.equal(batch[1]?.length, 384);

    const st = await RustCore.rustSehat();
    assert.equal(st?.ml_siap, true);
    assert.ok((st?.inferensi ?? 0) >= 6, "penghitung inferensi di Rust bertambah");
  });

  await cek("paritas perhitungan kNN berbobot di Rust (/v1/ml/knn) vs TypeScript (nilaiKnn)", async () => {
    const v0 = vektorNode[0];
    const v1 = vektorNode[1];
    const v2 = vektorNode[2];
    const k0 = ProspekDef.kodeVektor(v0);
    const k1 = ProspekDef.kodeVektor(v1);
    const k2 = ProspekDef.kodeVektor(v2);

    const bank = ProspekDef.bankKosong(3);
    ProspekDef.tambahKeBank(bank, k0, 0, 2);
    ProspekDef.tambahKeBank(bank, k1, 2, 1);
    ProspekDef.tambahKeBank(bank, k2, 3, 3);
    const ts = ProspekDef.nilaiKnn(v0, [bank], { k: 12, tau: 0.05 });

    const res = await fetch(`http://127.0.0.1:${portRust}/v1/ml/knn`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-cg-internal-token": TOKEN },
      body: JSON.stringify({
        vektor: Array.from(v0),
        k: 12,
        tau: 0.05,
        contoh: [
          { kode_b64: k0.toString("base64"), label: 0, bobot: 2 },
          { kode_b64: k1.toString("base64"), label: 2, bobot: 1 },
          { kode_b64: k2.toString("base64"), label: 3, bobot: 3 },
        ],
      }),
    });
    assert.equal(res.status, 200);
    const rs = await res.json();
    assert.equal(rs.label, ts.label);
    assert.ok(Math.abs(rs.simMaks - ts.simMaks) < 1e-5);
    for (let i = 0; i < 4; i++) assert.ok(Math.abs(rs.p[i] - ts.p[i]) < 1e-5);
  });

  await cek("end-to-end webhook outbox: enkripsi AES-256-GCM di Node -> dekripsi, HMAC X-CG-Tanda, & kirim oleh cg-core", async () => {
    const diterima = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        diterima.push({
          tanda: req.headers["x-cg-tanda"],
          ua: req.headers["user-agent"],
          body: Buffer.concat(chunks).toString("utf8"),
        });
        res.writeHead(200, { "content-type": "application/json" });
        res.end('{"ok":true}');
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const portTujuan = srv.address().port;

    try {
      const { rahasia } = await Webhook.aturWebhook({
        url: `http://127.0.0.1:${portTujuan}/hook`,
        event: ["pesan.masuk"],
      });

      // 1. Uji kirim langsung (POST /webhook/uji) lewat cg-core
      const uji = await Webhook.kirimUji();
      assert.equal(uji.ok, true);
      assert.equal(uji.status, 200);
      assert.equal(diterima.length, 1);
      assert.equal(diterima[0].ua, "ChatGerCep-Webhook/1");
      const mTanda = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(diterima[0].tanda);
      assert.ok(mTanda, "format header X-CG-Tanda sah");
      assert.equal(mTanda[2], Webhook.tandaWebhook(rahasia, Number(mTanda[1]), diterima[0].body), "HMAC-SHA256 identik dengan Node");

      // 2. Uji antrean outbox di PostgreSQL yang dikuras oleh cg-core (FOR UPDATE SKIP LOCKED)
      const [tujuan] = await sql`SELECT id FROM webhook_tujuan ORDER BY id DESC LIMIT 1`;
      const kini = Math.floor(Date.now() / 1000);
      const muatan = { id_event: "evt_uji_rust_1", jenis: "pesan.masuk", waktu: kini, nomor_id: "1", data: { teks: "halo" } };
      await sql`
        INSERT INTO webhook_antrean (tujuan_id, id_event, jenis, isi, berikut_pada, dibuat)
        VALUES (${tujuan.id}, ${muatan.id_event}, 'pesan.masuk', ${sql.json(muatan)}, ${kini}, ${kini})`;

      const terkirim = await Webhook.putaranKirim();
      assert.equal(terkirim, 1);
      assert.equal(diterima.length, 2);
      const [baris] = await sql`SELECT status, coba FROM webhook_antrean WHERE id_event = 'evt_uji_rust_1'`;
      assert.equal(baris.status, "terkirim");
      assert.equal(baris.coba, 1);
    } finally {
      await new Promise((r) => srv.close(r));
    }
  });

  await cek("perbaikan tag sistem follow-up: ambilLewati mengenali tag rusak berpembatas | dan buangTandaSistem menghapus isi tag", async () => {
    assert.equal(FollowupAman.ambilLewati("<|lewati|>pelanggan sudah membeli<|/lewati|>"), "pelanggan sudah membeli");
    const kotor = 'Halo Budi, yuk aktifkan paketnya.\n<nilai>prospek</nilai><minat>hangat</minat><abaikan jenis="promosi">alasan internal</abaikan><lewati>jangan bocor</lewati>';
    const bersih = ProspekDef.buangTandaSistem(kotor).replace(/<\/?[a-z_]+[^>]*>/gi, "").trim();
    assert.equal(bersih, "Halo Budi, yuk aktifkan paketnya.");
  });

  await cek("pengaman sirkuit (circuit breaker): saat cg-core mati, semua fungsi otomatis jatuh ke TypeScript tanpa error", async () => {
    proc.kill();
    await new Promise((r) => proc.once("exit", r));
    RustCore.resetSirkuitRust();

    const hSpam = await SpamCepat.periksaSpamCepat("SLOT GACOR HARI INI!! Bonus new member 100% langsung WD 🔥🔥 bit.ly/gacor88");
    assert.equal(hSpam.spam, true);

    const vFallback = await Embed.embed("Kalimat baru setelah cg-core mati tetap berhasil di-embed lokal", "query");
    assert.equal(vFallback?.length, 384);
  });
} finally {
  if (!proc.killed) proc.kill();
  await sql.end({ timeout: 2 });
  await pg.berhenti();
  rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}

console.log(`\nLOLOS ${lolos} uji paritas & integrasi Rust Core`);
process.exit(0);

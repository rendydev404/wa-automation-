// Screenshot saklar admin "Data akbaralatas.com otomatis" di halaman nomor (tab Informasi Usaha): mati, sedang menarik,
// menyala dengan status, daftar dokumen otomatis, dan galat sumber. Build standalone lokal + PostgreSQL sementara +
// akbaralatas.com tiruan yang menyajikan uji/data-sinkron-aa-contoh.json (bukan produksi).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-sinkron-aa");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-sinkron-aa");
const app = path.join(tmp, "app");
rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
mkdirSync(tmp, { recursive: true });
cpSync(path.join(akar, ".next/standalone"), app, { recursive: true });
cpSync(path.join(akar, ".next/static"), path.join(app, ".next/static"), { recursive: true });
if (existsSync(path.join(akar, "public"))) cpSync(path.join(akar, "public"), path.join(app, "public"), { recursive: true });
for (const f of [".env", ".env.local", ".env.production"]) rmSync(path.join(app, f), { force: true });

// akbaralatas.com tiruan (lambat 1,2 dtk supaya keadaan "Mengambil data…" sempat difoto)
const contoh = readFileSync(path.join(akar, "uji/data-sinkron-aa-contoh.json"), "utf8");
const toko = { status: 200 };
const tiruan = http.createServer((req, res) => {
  setTimeout(() => {
    if (toko.status !== 200) {
      res.statusCode = toko.status;
      return res.end("galat");
    }
    res.setHeader("content-type", "application/json");
    res.setHeader("etag", '"contoh-1"');
    res.end(contoh);
  }, 1200);
});
await new Promise((r) => tiruan.listen(0, "127.0.0.1", r));

const { mulaiPg, portBebas } = await import(pathToFileURL(path.join(akar, "uji/pg-lokal.mjs")).href);
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "data");
process.env.AUTH_SECRET = "s".repeat(48);
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db } = await lib("src/lib/db.ts");
const P = await lib("src/lib/pengguna.ts");
const { tambahNomor } = await lib("src/lib/numbers.ts");
const knowledge = await lib("src/lib/knowledge.ts");
const sql = await db();

// ---------- Data contoh ----------
const PASS = "Rahasia-uji-2026";
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Rendi", password: PASS });
await sql`UPDATE users SET peran = 'admin' WHERE id = ${admin.id}`;
for (const x of ["dashboard", "nomor", "admin"]) await P.tandaiTurSelesai(admin.id, x);
const nomor = await tambahNomor("CS akbaralatas.com", admin.id);
await sql`UPDATE numbers SET wa_id = '6285117600999' WHERE id = ${nomor.id}`;
await knowledge.tambahDokumen({ numberId: nomor.id, judul: "Instruksi CS Akbar Alatas", sumber: "teks", teks: "Kamu adalah CS toko produk digital Akbar Alatas. Sapa pelanggan dengan Kak, jawab singkat dan ramah." });
await sql.end({ timeout: 2 });

// ---------- Server lokal ----------
const port = await portBebas();
const dasar = `http://127.0.0.1:${port}`;
const env = {
  ...process.env,
  NODE_ENV: "production",
  PORT: String(port),
  HOSTNAME: "127.0.0.1",
  APP_URL: "http://127.0.0.1",
  META_GRAPH_URL: "http://127.0.0.1:9",
  HERMES_API_URL: "http://127.0.0.1:9",
  HERMES_API_KEY: "x",
  SINKRON_AA_URL: `http://127.0.0.1:${tiruan.address().port}/pengetahuan.json`,
  SINKRON_AA_RAHASIA: "rahasia-ss-0123456789abcdef",
};
const server = spawn(process.execPath, ["server.js"], { cwd: app, env, stdio: ["ignore", "pipe", "pipe"] });
server.stderr.on("data", (b) => process.stderr.write(`[server] ${b}`));
let siap = false;
for (let i = 0; i < 200 && !siap; i++) {
  try {
    siap = (await fetch(`${dasar}/api/health`)).ok;
  } catch {}
  if (!siap) await new Promise((r) => setTimeout(r, 150));
}
if (!siap) throw new Error("server tidak siap");

// ---------- Chrome headless lewat CDP ----------
const portCdp = await portBebas();
const chrome = spawn("C:/Program Files/Google/Chrome/Application/chrome.exe", [
  "--headless=new", `--remote-debugging-port=${portCdp}`, `--user-data-dir=${path.join(tmp, "chrome")}`, "--no-first-run", "--no-default-browser-check", "--hide-scrollbars", "about:blank",
]);
let ws;
for (let i = 0; i < 100 && !ws; i++) {
  try {
    const hal = (await (await fetch(`http://127.0.0.1:${portCdp}/json/list`)).json()).find((d) => d.type === "page");
    if (hal) ws = new WebSocket(hal.webSocketDebuggerUrl);
  } catch {}
  if (!ws) await new Promise((r) => setTimeout(r, 150));
}
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let idBerikut = 1;
const tunggu = new Map();
const pendengar = [];
ws.addEventListener("message", (e) => {
  const m = JSON.parse(e.data);
  if (m.id && tunggu.has(m.id)) {
    const { ok, gagal } = tunggu.get(m.id);
    tunggu.delete(m.id);
    m.error ? gagal(new Error(m.error.message)) : ok(m.result);
  } else if (m.method) for (const f of pendengar) f(m);
});
const cdp = (method, params = {}) => new Promise((ok, gagal) => { const id = idBerikut++; tunggu.set(id, { ok, gagal }); ws.send(JSON.stringify({ id, method, params })); });
const tidur = (ms) => new Promise((r) => setTimeout(r, ms));
await cdp("Page.enable");
await cdp("Runtime.enable");
await cdp("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }, { name: "prefers-reduced-motion", value: "reduce" }] });
const evaluasi = async (expr) => (await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result.value;
let kunjungan = 0;
async function buka(jalur) {
  const muat = new Promise((r) => { const f = (m) => { if (m.method === "Page.loadEventFired") { pendengar.splice(pendengar.indexOf(f), 1); r(); } }; pendengar.push(f); });
  const [j, h] = jalur.split("#");
  await cdp("Page.navigate", { url: `${dasar}${j}${j.includes("?") ? "&" : "?"}v=${++kunjungan}${h ? `#${h}` : ""}` });
  await muat;
  await tidur(1600);
}
async function foto(nama, { pilih, penuh = false } = {}) {
  await tidur(300);
  let clip;
  await evaluasi(`(() => { let st = document.getElementById("ss-sembunyi"); if (${!!pilih}) { if (!st) { st = document.createElement("style"); st.id = "ss-sembunyi"; document.head.append(st); } st.textContent = "header, .sticky, [class*='sticky'], .fixed:not([role=dialog]) { visibility: hidden !important; }"; } else if (st) st.remove(); })()`);
  if (pilih) {
    const r = await evaluasi(`(() => { const el = ${pilih}; if (!el) return null; el.scrollIntoView({ block: "start" }); const b = el.getBoundingClientRect(); return { x: b.left + scrollX, y: b.top + scrollY, w: b.width, h: b.height }; })()`);
    if (!r) throw new Error(`elemen tidak ada: ${nama}`);
    clip = { x: Math.max(0, r.x - 12), y: Math.max(0, r.y - 12), width: r.w + 24, height: r.h + 24, scale: 1 };
  }
  const { data } = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: penuh || !!clip, ...(clip ? { clip } : {}) });
  writeFileSync(path.join(keluar, `${nama}.png`), Buffer.from(data, "base64"));
  console.log(`  foto ${nama}.png`);
}
async function masuk(email) {
  await cdp("Network.enable");
  await cdp("Network.clearBrowserCookies");
  await buka("/login");
  await evaluasi(`(() => {
    const isi = (id, v) => { const el = document.getElementById(id); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
    isi("email", ${JSON.stringify(email)}); isi("password", ${JSON.stringify(PASS)});
    document.querySelector("form").requestSubmit();
  })()`);
  for (let i = 0; i < 60; i++) {
    await tidur(200);
    if ((await evaluasi("location.pathname")) !== "/login") break;
  }
  await tidur(800);
}
const tungguTeks = async (teks, ms = 15000) => {
  for (let i = 0; i < ms / 150; i++) {
    if (await evaluasi(`document.body.innerText.includes(${JSON.stringify(teks)})`)) return;
    await tidur(150);
  }
  throw new Error(`teks tidak muncul: ${teks}`);
};
const ASIDE = `[...document.querySelectorAll("aside")].find((a) => a.offsetParent !== null && a.innerText.includes("Data akbaralatas.com otomatis"))`;
const KARTU_AA = `[...document.querySelectorAll("section.card")].find((s) => s.offsetParent !== null && s.querySelector("h2")?.textContent.includes("Data akbaralatas.com otomatis"))`;
const klikSaklarAa = () => evaluasi(`(${KARTU_AA}).querySelector('[role=switch]').click()`);

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop-1440"], [390, true, "hp"]]) {
    await cdp("Emulation.setDeviceMetricsOverride", hp ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: lebar, height: 900, deviceScaleFactor: 1, mobile: false });
    await masuk("admin@contoh.test");
    // keadaan awal: saklar mati
    toko.status = 200;
    await buka(`/nomor/${nomor.id}#knowledge`);
    await tungguTeks("Data akbaralatas.com otomatis");
    await foto(`01-tab-informasi-usaha-saklar-mati-${akhiran}`, { penuh: true });
    await foto(`02-kartu-data-otomatis-mati-${akhiran}`, { pilih: ASIDE });
    // nyalakan: sedang menarik lalu menyala dengan status
    await klikSaklarAa();
    await tidur(250);
    await foto(`03-sedang-mengambil-data-${akhiran}`, { pilih: KARTU_AA });
    await tungguTeks("Terakhir diperbarui");
    await buka(`/nomor/${nomor.id}#knowledge`);
    await tungguTeks("produk,");
    await foto(`04-kartu-data-otomatis-menyala-${akhiran}`, { pilih: ASIDE });
    await foto(`05-tab-informasi-usaha-menyala-dengan-dokumen-otomatis-${akhiran}`, { penuh: true });
    // galat sumber: matikan lalu nyalakan saat akbaralatas.com error
    await klikSaklarAa();
    await tidur(1500);
    toko.status = 502;
    await klikSaklarAa();
    await tungguTeks("Gagal mengambil data");
    await foto(`06-galat-sumber-${akhiran}`, { pilih: KARTU_AA });
    // bersihkan untuk putaran berikutnya
    toko.status = 200;
    await klikSaklarAa();
    await tidur(2500);
    const sqlBersih = (await import(pathToFileURL(path.join(akar, "node_modules/postgres/src/index.js")).href)).default(pg.url, { max: 1 });
    await sqlBersih`DELETE FROM documents WHERE nama_berkas = 'sinkron:akbaralatas'`;
    await sqlBersih`UPDATE settings SET nilai = '[]' WHERE kunci = 'sinkron_aa_nomor'`;
    await sqlBersih`DELETE FROM settings WHERE kunci IN ('sinkron_aa_status', 'sinkron_aa_etag') OR kunci LIKE 'sinkron_aa_hash:%'`;
    await sqlBersih.end({ timeout: 2 });
  }
} finally {
  chrome.kill();
  server.kill();
  tiruan.close();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

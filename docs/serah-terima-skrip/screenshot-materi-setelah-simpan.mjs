// Screenshot form produk Katalog Pintar: keterangan video/PDF di form "Produk baru" & "Ubah produk", katalog kosong
// tanpa "Tidak ada produk yang cocok", dan form "Materi jawaban" yang langsung terbuka setelah produk baru disimpan. Build standalone lokal + PostgreSQL sementara +
// AI tiruan (bukan produksi, tanpa kredensial asli).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-materi-setelah-simpan");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-materi-simpan");
const app = path.join(tmp, "app");
rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
mkdirSync(tmp, { recursive: true });
cpSync(path.join(akar, ".next/standalone"), app, { recursive: true });
cpSync(path.join(akar, ".next/static"), path.join(app, ".next/static"), { recursive: true });
if (existsSync(path.join(akar, "public"))) cpSync(path.join(akar, "public"), path.join(app, "public"), { recursive: true });
for (const f of [".env", ".env.local", ".env.production"]) rmSync(path.join(app, f), { force: true });

const { mulaiPg, portBebas } = await import(pathToFileURL(path.join(akar, "uji/pg-lokal.mjs")).href);
const pg = await mulaiPg({ dir: path.join(tmp, "pg"), sementara: true });
process.env.DATABASE_URL = pg.url;
process.env.DATA_DIR = path.join(tmp, "data");
process.env.AUTH_SECRET = "s".repeat(48);
const lib = (f) => import(pathToFileURL(path.join(akar, f)).href);
const { db, sekarang } = await lib("src/lib/db.ts");
const P = await lib("src/lib/pengguna.ts");
const { tambahNomor } = await lib("src/lib/numbers.ts");
const { tambahDokumen } = await lib("src/lib/knowledge.ts");
const KAT = await lib("src/lib/katalog.ts");
const KP = await lib("src/lib/katalog-pintar.ts");
const sql = await db();

// ---------- Data contoh ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const griya = await P.buatAkun({ email: "griya@contoh.test", nama: "Griya Aster Properti", password: PASS });
for (const x of ["dashboard", "nomor", "katalog-pintar", "baru:katalog-pintar"]) await P.tandaiTurSelesai(griya.id, x);
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${griya.id}, 'Bisnis', ${t - 86400}, ${t + 30 * 86400}, 3, 4000, 'admin')`;
await sql`UPDATE users SET created_at = ${t - 60 * 86400} WHERE id = ${griya.id}`;
const nomor = await tambahNomor("Marketing Griya Aster", griya.id);
await sql`UPDATE numbers SET wa_id = '6281277778888', bot_aktif = true, katalog_pintar = true, created_at = ${t - 40 * 86400} WHERE id = ${nomor.id}`;
await tambahDokumen({ numberId: nomor.id, judul: "Usaha", sumber: "teks", teks: "Griya Aster Properti, developer perumahan di Cibitung & Bekasi." });
await sql.end({ timeout: 2 });

// ---------- AI tiruan (format Hermes/OpenAI) ----------
const ai = http.createServer((req, res) => {
  let b = "";
  req.on("data", (c) => (b += c));
  req.on("end", () => {
    if (req.url.endsWith("/models")) return res.end("{}");
    const j = JSON.parse(b || "{}");
    const pesan = JSON.stringify(j.messages?.at(-1)?.content ?? "").toLowerCase();
    const teks = pesan.includes("video")
      ? `Ada Kak, ini video rute ke lokasi Grand Aster Permata 👇\n<kirim_produk>M${video1}</kirim_produk>`
      : `Siap Kak, ini brosur Grand Aster Permata ya 👇 Kalau mau survei lokasi, kabari saja hari & jamnya.\n<kirim_produk>M${brosur1}</kirim_produk>`;
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: teks } }], usage: { prompt_tokens: 10, completion_tokens: 10 } }));
  });
});
await new Promise((r) => ai.listen(0, "127.0.0.1", r));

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
  HERMES_API_URL: `http://127.0.0.1:${ai.address().port}`,
  HERMES_API_KEY: "x",
  // Bot Telegram tiruan: token palsu, webhook tidak didaftarkan (APP_URL bukan https), tidak ada panggilan keluar.
  TELEGRAM_BOT_TOKEN: "123456:contoh",
  TELEGRAM_BOT_USERNAME: "ChatGerCepBot",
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
async function ukuran(lebar, hp) {
  await cdp("Emulation.setDeviceMetricsOverride", { width: lebar, height: hp ? 844 : 900, deviceScaleFactor: hp ? 2 : 1, mobile: hp });
}
async function foto(nama, { pilih, penuh = false } = {}) {
  await tidur(500);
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
const klikTeks = async (teks, dalam = "document") =>
  evaluasi(`(() => { const b = [...(${dalam}).querySelectorAll("button, summary, a")].filter((x) => x.offsetParent !== null).find((x) => x.textContent.trim().includes(${JSON.stringify(teks)})); if (!b) return false; b.click(); return true; })()`);
const tungguTeks = async (teks) => {
  for (let i = 0; i < 80; i++) {
    if (await evaluasi(`document.body.innerText.includes(${JSON.stringify(teks)})`)) return;
    await tidur(150);
  }
  throw new Error(`teks tidak muncul: ${teks}`);
};
const kartu = (judul) => `[...document.querySelectorAll("section.card")].find((s) => s.offsetParent !== null && s.querySelector("h2")?.textContent.includes(${JSON.stringify(judul)}))`;
const sql2 = postgresBaru();
function postgresBaru() {
  return import(pathToFileURL(path.join(akar, "node_modules/postgres/src/index.js")).href).then((m) => m.default(pg.url, { max: 1 }));
}

const isiInput = (pilih, v) =>
  evaluasi(`(() => { const el = ${pilih}; const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype; Object.getOwnPropertyDescriptor(proto, "value").set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const formProduk = `document.querySelector("form.animate-masuk")`;

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    const s = await sql2;
    await s`DELETE FROM produk WHERE number_id = ${nomor.id}`;
    await masuk("griya@contoh.test");
    // 1. Katalog kosong (sebelum form dibuka).
    await buka(`/nomor/${nomor.id}#katalog`);
    await tungguTeks("Belum ada produk");
    await foto(`01-katalog-kosong-${akhiran}`, { pilih: kartu("Katalog produk") });
    // 2. Form "Produk baru": keterangan video/PDF + tanpa "Tidak ada produk yang cocok".
    await klikTeks("Tambah produk");
    await tungguTeks("Simpan produk dulu");
    await foto(`02-form-produk-baru-${akhiran}`, { pilih: kartu("Katalog produk") });
    // 3. Isi lalu simpan: form "Materi jawaban" langsung terbuka di produk baru.
    await isiInput(`${formProduk}.querySelector("input[maxlength]")`, "Grand Aster Permata tipe 36/72");
    await isiInput(`${formProduk}.querySelector("input[inputmode=numeric]")`, "450000000");
    await isiInput(`${formProduk}.querySelector("textarea")`, "2 lantai, SHM, carport 1 mobil");
    await tidur(300);
    await foto(`03-form-terisi-${akhiran}`, { pilih: kartu("Katalog produk") });
    await evaluasi(`${formProduk}.requestSubmit()`);
    await tungguTeks("Produk tersimpan. Tambahkan video");
    await tidur(800);
    await foto(`04-materi-langsung-terbuka-${akhiran}`, { pilih: kartu("Katalog produk") });
    // 4. Viewport saat itu (posisi gulir otomatis ke form materi).
    await cdp("Page.captureScreenshot", { format: "png" }).then(({ data }) => writeFileSync(path.join(keluar, `05-layar-setelah-simpan-${akhiran}.png`), Buffer.from(data, "base64")));
    console.log(`  foto 05-layar-setelah-simpan-${akhiran}.png`);
    // 5. Muat ulang: form materi tidak terbuka lagi; lalu form "Ubah produk" dengan keterangan versi ubah.
    await buka(`/nomor/${nomor.id}#katalog`);
    await tungguTeks("Grand Aster Permata");
    await foto(`06-setelah-muat-ulang-${akhiran}`, { pilih: kartu("Katalog produk") });
    await evaluasi(`document.querySelector('[aria-label^="Ubah Grand"]').click()`);
    await tungguTeks("diatur di “Materi jawaban”");
    await foto(`07-form-ubah-produk-${akhiran}`, { pilih: kartu("Katalog produk") });
  }
} finally {
  chrome.kill();
  server.kill();
  ai.close();
  await (await sql2).end({ timeout: 2 }).catch(() => {});
  await pg.berhenti().catch(() => {});
}
process.exit(0);

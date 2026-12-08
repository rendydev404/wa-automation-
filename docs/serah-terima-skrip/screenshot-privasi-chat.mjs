// Screenshot privasi histori chat (hanya admin yang tidak melihat chat pengguna lain): admin membuka nomor milik pengguna lain (tab Percakapan tidak ada, API 404),
// admin membuka nomornya sendiri (tab ada), developer membuka nomor pengguna lain (tab ada), pengguna (tab ada).
// Build standalone lokal + PostgreSQL sementara + data contoh (bukan produksi).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-privasi-chat");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-privasi-chat");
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
const sql = await db();

// ---------- Data contoh ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Rendi", password: PASS });
await sql`UPDATE users SET peran = 'admin' WHERE id = ${admin.id}`;
const dev = await P.buatAkun({ email: "dev@contoh.test", nama: "Dev Internal", password: PASS });
await sql`UPDATE users SET peran = 'developer' WHERE id = ${dev.id}`;
const zach = await P.buatAkun({ email: "zach@contoh.test", nama: "ZACH ANWAR", password: PASS });
for (const u of [admin.id, dev.id, zach.id]) for (const x of ["dashboard", "nomor", "admin"]) await P.tandaiTurSelesai(u, x);
async function nomorDenganChat(label, wa, pemilik, nama) {
  const n = await tambahNomor(label, pemilik);
  await sql`UPDATE numbers SET wa_id = ${wa} WHERE id = ${n.id}`;
  const [p] = await sql`INSERT INTO percakapan (number_id, kunci, telepon, nama, cuplikan, pengirim_akhir, masuk_n, bot_n, terakhir_pada)
    VALUES (${n.id}, ${n.id + ":6281200000001"}, '6281200000001', ${nama}, 'Harganya berapa kak?', 1, 2, 1, ${t - 300}) RETURNING id`;
  for (const [peran, teks, m] of [[0, "Halo kak, mau tanya produknya", 9], [1, "Halo Kak, silakan, mau tanya apa?", 8], [0, "Harganya berapa kak?", 5]])
    await sql`INSERT INTO pesan_chat (percakapan_id, peran, teks, waktu) VALUES (${p.id}, ${peran}, ${teks}, ${t - m * 60})`;
  return n;
}
const nomorZach = await nomorDenganChat("Toko Zach", "628814051850", zach.id, "Pelanggan Zach");
const nomorAdmin = await nomorDenganChat("CS Admin", "628814051899", admin.id, "Pelanggan Admin");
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

const adaTab = () => evaluasi(`[...document.querySelectorAll("button, a, [role=tab]")].some((x) => x.offsetParent !== null && x.textContent.trim().startsWith("Percakapan"))`);
const hasil = [];
try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await cdp("Emulation.setDeviceMetricsOverride", { width: lebar, height: hp ? 844 : 900, deviceScaleFactor: hp ? 2 : 1, mobile: hp });
    await masuk("admin@contoh.test");
    await buka(`/nomor/${nomorZach.id}`);
    await tungguTeks("Koneksi");
    hasil.push(`[${akhiran}] admin buka nomor pengguna lain: tab Percakapan ${await adaTab() ? "ADA (SALAH)" : "tidak ada"}`);
    await foto(`01-admin-nomor-pengguna-lain-${akhiran}`);
    await foto(`02-admin-nomor-pengguna-lain-penuh-${akhiran}`, { penuh: true });
    if (!hp) {
      const api = await evaluasi(`fetch("/api/percakapan?number_id=${nomorZach.id}").then((r) => r.status)`);
      const apiSendiri = await evaluasi(`fetch("/api/percakapan?number_id=${nomorAdmin.id}").then((r) => r.status)`);
      hasil.push(`API /api/percakapan nomor pengguna lain oleh admin: HTTP ${api}; nomor sendiri: HTTP ${apiSendiri}`);
      await buka(`/nomor/${nomorZach.id}#percakapan`);
      await foto(`03-admin-paksa-hash-percakapan-${akhiran}`);
    }
    await buka(`/nomor/${nomorAdmin.id}#percakapan`);
    await tungguTeks("Pelanggan Admin");
    hasil.push(`[${akhiran}] admin buka nomornya sendiri: tab Percakapan ${await adaTab() ? "ada" : "TIDAK ADA (SALAH)"}`);
    await foto(`04-admin-nomor-sendiri-percakapan-${akhiran}`);
    await masuk("dev@contoh.test");
    await buka(`/nomor/${nomorZach.id}#percakapan`);
    await tungguTeks("Pelanggan Zach");
    hasil.push(`[${akhiran}] developer buka nomor pengguna lain: tab Percakapan ${await adaTab() ? "ada" : "TIDAK ADA (SALAH)"}`);
    if (!hp) hasil.push(`API nomor pengguna lain oleh developer: HTTP ${await evaluasi(`fetch("/api/percakapan?number_id=${nomorZach.id}").then((r) => r.status)`)}`);
    await foto(`06-developer-nomor-pengguna-lain-${akhiran}`);
    await masuk("zach@contoh.test");
    await buka(`/nomor/${nomorZach.id}#percakapan`);
    await tungguTeks("Pelanggan Zach");
    hasil.push(`[${akhiran}] pengguna buka nomornya sendiri: tab Percakapan ${await adaTab() ? "ada" : "TIDAK ADA (SALAH)"}`);
    await foto(`05-pengguna-nomor-sendiri-percakapan-${akhiran}`);
  }
  console.log(hasil.join(" | "));
} finally {
  chrome.kill();
  server.kill();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

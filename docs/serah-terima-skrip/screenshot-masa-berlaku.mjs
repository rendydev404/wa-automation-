// Screenshot masa berlaku (2026-12-09): izin Katalog Pintar per nomor & nomor WhatsApp tambahan bisa diberi batas hari,
// lewat = mati otomatis. Build standalone lokal + PostgreSQL sementara (bukan produksi, tanpa kredensial asli).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-masa-berlaku");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-masa-berlaku");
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

/** PDF satu halaman yang sah (teks saja), cukup untuk materi brosur contoh. */
function pdfContoh(judul) {
  const isi = `BT /F1 28 Tf 72 720 Td (${judul}) Tj ET`;
  const obj = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${isi.length} >>\nstream\n${isi}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const pos = [];
  obj.forEach((o, i) => {
    pos.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${obj.length + 1}\n0000000000 65535 f \n${pos.map((p) => `${String(p).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${obj.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(out);
}

// ---------- Data contoh ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const admin = await P.buatAkun({ email: "dev@contoh.test", nama: "Developer ChatGerCep", password: PASS });
await sql`UPDATE users SET peran = 'developer' WHERE id = ${admin.id}`;
for (const x of ["dashboard", "nomor", "admin"]) await P.tandaiTurSelesai(admin.id, x);
// Akun paket Bisnis (3 nomor), ketiga nomornya sudah terpakai.
const griya = await P.buatAkun({ email: "griya@contoh.test", nama: "Griya Aster Properti", password: PASS });
for (const x of ["dashboard", "nomor", "katalog-pintar", "baru:katalog-pintar"]) await P.tandaiTurSelesai(griya.id, x);
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${griya.id}, 'Bisnis', ${t - 86400}, ${t + 30 * 86400}, 3, 4000, 'admin')`;
const nomorId = {};
for (const [label, wa] of [["Marketing Cibitung", "6281277778888"], ["Marketing Bekasi", "6281277779999"], ["CS Kantor Pusat", "6281277770000"]]) {
  const n = await tambahNomor(label, griya.id);
  nomorId[label] = n.id;
  await sql`UPDATE numbers SET wa_id = ${wa}, bot_aktif = true WHERE id = ${n.id}`;
  await tambahDokumen({ numberId: n.id, judul: "Usaha", sumber: "teks", teks: "Griya Aster Properti, developer perumahan di Cibitung & Bekasi." });
}
// Cibitung: izin 30 hari lagi; Bekasi: izin sudah lewat 2 hari lalu (mati otomatis); CS: belum diizinkan.
// Ditulis sebelum server menyala: server memegang data nomor di memori.
await sql`UPDATE numbers SET katalog_pintar = true, katalog_pintar_sampai = ${t + 30 * 86400 - 60} WHERE id = ${nomorId["Marketing Cibitung"]}`;
await sql`UPDATE numbers SET katalog_pintar = true, katalog_pintar_sampai = ${t - 2 * 86400} WHERE id = ${nomorId["Marketing Bekasi"]}`;
await sql.end({ timeout: 2 });

// ---------- Server lokal ----------
const port = await portBebas();
const dasar = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", APP_URL: "http://127.0.0.1", META_GRAPH_URL: "http://127.0.0.1:9", HERMES_API_URL: "http://127.0.0.1:9", HERMES_API_KEY: "x", TELEGRAM_BOT_TOKEN: "123456:contoh", TELEGRAM_BOT_USERNAME: "ChatGerCepBot" };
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

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    const s = await sql2;
    const k = Math.floor(Date.now() / 1000);
    await s`UPDATE users SET nomor_tambahan = 0, nomor_tambahan_sampai = NULL WHERE id = ${griya.id}`;
    await masuk("dev@contoh.test");
    // 1. Katalog Pintar: pilihan masa berlaku + status tiap nomor (sisa hari / sudah berakhir).
    await buka(`/admin/pengguna/${griya.id}#pengaturan`);
    await tungguTeks("Masa berlaku");
    // Cache nomor di server tidak membaca reset SQL: matikan CS lewat UI bila masih menyala dari putaran sebelumnya.
    if (await evaluasi(`${kartu("Katalog Pintar")}.querySelector('[aria-label="Izinkan Katalog Pintar untuk CS Kantor Pusat"]').getAttribute("aria-checked") === "true"`)) {
      await evaluasi(`${kartu("Katalog Pintar")}.querySelector('[aria-label="Izinkan Katalog Pintar untuk CS Kantor Pusat"]').click()`);
      await tungguTeks("nomor ini dicabut");
      await buka(`/admin/pengguna/${griya.id}#pengaturan`);
      await tungguTeks("Masa berlaku");
    }
    await foto(`01-katalog-pintar-masa-berlaku-${akhiran}`, { pilih: kartu("Katalog Pintar") });
    // 2. Pilih 7 hari lalu izinkan CS Kantor Pusat.
    await klikTeks("7 hari", kartu("Katalog Pintar"));
    await evaluasi(`${kartu("Katalog Pintar")}.querySelector('[aria-label="Izinkan Katalog Pintar untuk CS Kantor Pusat"]').click()`);
    await tungguTeks("selama 7 hari, lalu mati otomatis");
    await foto(`02-katalog-pintar-izin-7-hari-${akhiran}`, { pilih: kartu("Katalog Pintar") });
    // 3. Nomor tambahan: +2, pilihan masa berlaku muncul (bawaan 30 hari), pratinjau menyebut kapan kembali.
    await buka(`/admin/pengguna/${griya.id}#paket`);
    await tungguTeks("Nomor WhatsApp tambahan");
    await klikTeks("+2", kartu("Nomor WhatsApp tambahan"));
    await tungguTeks("setelah 30 hari kembali ke 3 nomor");
    await foto(`03-nomor-tambahan-pilih-masa-${akhiran}`, { pilih: kartu("Nomor WhatsApp tambahan") });
    await klikTeks("Simpan", kartu("Nomor WhatsApp tambahan"));
    await tungguTeks("berlaku 30 hari lalu mati otomatis");
    await tungguTeks("sisa 30 hari");
    await foto(`04-nomor-tambahan-tersimpan-${akhiran}`, { pilih: kartu("Nomor WhatsApp tambahan") });
    // 4. Sisi pengguna: kartu langganan menyebut tanggal berakhir.
    await masuk("griya@contoh.test");
    await buka("/dashboard");
    await tungguTeks("nomor tambahan s.d.");
    await foto(`05-pengguna-dasbor-${akhiran}`, { pilih: `[...document.querySelectorAll("p")].find((p) => p.offsetParent !== null && p.textContent.includes("nomor tambahan s.d.")).closest("section, .card")` });
    // 5. Masa tambahan lewat: mati otomatis, kuota kembali 3, admin melihat peringatan.
    await s`UPDATE users SET nomor_tambahan_sampai = ${k - 3600} WHERE id = ${griya.id}`;
    await masuk("dev@contoh.test");
    await buka(`/admin/pengguna/${griya.id}#paket`);
    await tungguTeks("mati otomatis");
    await foto(`06-nomor-tambahan-berakhir-${akhiran}`, { pilih: kartu("Nomor WhatsApp tambahan") });
    await foto(`07-paket-kuota-halaman-berakhir-${akhiran}`, { penuh: true });
  }
} finally {
  chrome.kill();
  server.kill();
  await (await sql2).end({ timeout: 2 }).catch(() => {});
  await pg.berhenti().catch(() => {});
}
process.exit(0);

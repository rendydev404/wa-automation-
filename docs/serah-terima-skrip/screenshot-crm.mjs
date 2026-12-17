// Screenshot halaman Admin › CRM (daftar akun per keadaan + tombol Chat WA berpesan dinamis): semua tab, pesan terbuka,
// pencarian, keadaan kosong, menu. Build standalone lokal + PostgreSQL sementara + data contoh (bukan produksi).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-crm");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-crm");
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
const H = 86400;
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Rendi", password: PASS });
await sql`UPDATE users SET peran = 'admin' WHERE id = ${admin.id}`;
for (const x of ["dashboard", "nomor", "admin"]) await P.tandaiTurSelesai(admin.id, x);
const { setSetting } = await lib("src/lib/db.ts");
await setSetting("kuota_percobaan_ulang", "sekali");
await setSetting("kuota_percobaan_hari", "3");
const [paket] = await sql`SELECT id FROM paket ORDER BY id LIMIT 1`;
const [cs] = await sql`INSERT INTO numbers(sesi, label, created_at, wa_id) VALUES ('cs-contoh', 'CS', ${t}, '62895354873838') RETURNING id`;
let urut = 0;
async function akun(nama, email, { daftar = 10, wa = null, pribadi = null, chatCs = null, trialMulai = null, kuotaHabis = false, langganan = [], tagihan = [] } = {}) {
  const u = await P.buatAkun({ email, nama, password: PASS });
  await sql`UPDATE users SET created_at = ${t - daftar * H}, login_terakhir = ${t - 3 * 3600}, percobaan_mulai = ${trialMulai === null ? null : t - trialMulai * H},
            kuota_habis_diberitahu = ${kuotaHabis ? t - H : null} WHERE id = ${u.id}`;
  if (wa || pribadi) {
    const n = await tambahNomor("Toko", u.id);
    await sql`UPDATE numbers SET wa_id = ${wa}, teruskan_ke = ${pribadi}, last_connected_at = ${wa ? t - H : null} WHERE id = ${n.id}`;
  }
  if (chatCs) {
    await sql`INSERT INTO percakapan(number_id, kunci, telepon, nama, terakhir_pada) VALUES (${cs.id}, ${"cs-" + u.id}, ${chatCs}, ${nama}, ${t})`;
    await sql`UPDATE users SET cs_kunci = ${"cs-" + u.id} WHERE id = ${u.id}`;
  }
  for (const [nm, m, s] of langganan)
    await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${u.id}, ${nm}, ${t + m * H}, ${t + s * H}, 1, 2000, 'midtrans')`;
  for (const [nm, status, lalu] of tagihan)
    await sql`INSERT INTO transaksi(order_id, user_id, paket_id, nama_paket, jumlah, status, kanal, dibuat) VALUES (${`WA-${u.id}-${t - lalu * H}-${urut++}`}, ${u.id}, ${paket.id}, ${nm}, 149000, ${status}, 'gopay', ${t - lalu * H})`;
  return u;
}
await akun("Siti Rahma", "siti.laundry@contoh.test", { daftar: 40, langganan: [["Bisnis", -10, 20]] });
await akun("Agus Prasetyo", "agus.bengkel@contoh.test", { daftar: 2 });
await akun("Dewi Lestari", "dewi.catering@contoh.test", { daftar: 6, wa: "6281288880001", trialMulai: 1 });
await akun("Bayu Nugroho", "bayu.properti@contoh.test", { daftar: 50, wa: "6281299990002", langganan: [["Starter", -55, -9]] });
const fajar = await akun("Fajar Hidayat", "fajar.klinik@contoh.test", { daftar: 9, wa: "6281377770003", pribadi: "6281377770099", trialMulai: 6 });
await akun("Maya Sari", "maya.skincare@contoh.test", { daftar: 33, wa: "6285611112222", langganan: [["Starter", -27, 3]] });
const rina = await akun("Rina Wulandari", "rina.kursus@contoh.test", { daftar: 4, wa: "6285744443333", chatCs: "6285744443333", trialMulai: 2, kuotaHabis: true, tagihan: [["Bisnis", "kedaluwarsa", 1]] });
await akun("Hendra Wijaya", "hendra.toko@contoh.test", { daftar: 12, wa: "6287855556666", trialMulai: 5, kuotaHabis: true });
await akun("", "tanpa.nama@contoh.test", { daftar: 1 });
const hendra = (await sql`SELECT id FROM users WHERE email = 'hendra.toko@contoh.test'`)[0];
await sql`INSERT INTO crm_hubungi(user_id, admin_id, keadaan, pertama, pada) VALUES
  (${rina.id}, ${admin.id}, 'gagal_bayar', false, ${t - 2 * 3600}),
  (${fajar.id}, ${admin.id}, 'trial_habis', true, ${t - 26 * 3600}),
  (${hendra.id}, ${admin.id}, 'trial_habis', true, ${t - 600})`;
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

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await cdp("Emulation.setDeviceMetricsOverride", hp ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: lebar, height: 900, deviceScaleFactor: 1, mobile: false });
    await masuk("admin@contoh.test");
    await buka("/admin/crm");
    await tungguTeks("Belum scan QR");
    await foto(`01-layar-pertama-${akhiran}`);
    await foto(`02-semua-penuh-${akhiran}`, { penuh: true });
    await evaluasi(`document.querySelectorAll("li details")[1]?.setAttribute("open", "")`);
    await tidur(300);
    await foto(`03-pesan-terbuka-${akhiran}`, { pilih: `document.querySelectorAll("ul[data-analitik-privat] > li")[1]` });
    for (const [i, k] of ["gagal_bayar", "mau_habis", "trial_habis", "belum_scan", "paket_habis", "trial", "berlangganan"].entries()) {
      await buka(`/admin/crm?k=${k}`);
      await foto(`${String(i + 4).padStart(2, "0")}-tab-${k}-${akhiran}`, { penuh: true });
    }
    await buka("/admin/crm?q=0857");
    await foto(`11-cari-nomor-0857-${akhiran}`, { penuh: true });
    await buka("/admin/crm?q=tidakada");
    await foto(`12-hasil-kosong-${akhiran}`, { penuh: true });
    // Batas harian tercapai: ubah batas lewat form jadi 1 (sudah 1 chat pertama hari ini), lalu kembalikan ke 20.
    const ubahBatas = async (n) => {
      await buka("/admin/crm");
      await evaluasi(`(() => { const el = document.getElementById("batas-pertama"); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, "${n}"); el.dispatchEvent(new Event("input", { bubbles: true })); el.form.requestSubmit(); })()`);
      await tungguTeks(`Batas chat pertama: ${n}`);
      await buka("/admin/crm");
    };
    await ubahBatas(1);
    await foto(`14-batas-tercapai-layar-pertama-${akhiran}`);
    await foto(`15-batas-tercapai-penuh-${akhiran}`, { penuh: true });
    await ubahBatas(20);
    if (hp) {
      await buka("/admin/crm");
      await klikTeks("Lainnya");
      await tidur(600);
      await foto(`13-menu-lainnya-${akhiran}`);
    }
  }
} finally {
  chrome.kill();
  server.kill();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

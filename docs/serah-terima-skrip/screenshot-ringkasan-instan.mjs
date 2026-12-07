// Screenshot + ukur pindah periode Ringkasan admin yang kini instan di browser (angka keenam periode dikirim sekaligus,
// klik periode = ganti URL lewat history API, tanpa permintaan ke server). Diukur: waktu klik -> tampilan berganti
// (2 frame), jumlah permintaan jaringan saat klik, dan tur panduan tetap menyorot kartu yang terlihat.
// Build standalone lokal + PostgreSQL sementara + data contoh (bukan produksi).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-ringkasan-instan");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-ringkasan-instan");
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
const { db, sekarang, setSetting } = await lib("src/lib/db.ts");
const P = await lib("src/lib/pengguna.ts");
const { tambahNomor } = await lib("src/lib/numbers.ts");
const { tambahDokumen } = await lib("src/lib/knowledge.ts");
const N = await lib("src/lib/numbers.ts");
const L = await lib("src/lib/langganan.ts");
const sql = await db();

// ---------- Data contoh: 2 pembeli tunai, 1 voucher berbayar, 3 paket gratis dari admin (Rp1) ----------
const PASS = "Rahasia-uji-2026";
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Admin", password: PASS, peran: "admin" });
for (const x of ["admin"]) await P.tandaiTurSelesai(admin.id, x).catch(() => {});
const kini = sekarang();
let urut = 0;
const pelanggan = async (nama, paket, jumlah, metode) => {
  const u = await P.buatAkun({ email: `p${++urut}@contoh.test`, nama, password: PASS });
  const [{ id }] = await sql`INSERT INTO langganan(user_id, paket_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber)
    VALUES (${u.id}, NULL, ${paket}, ${kini - 3 * 86400}, ${kini + 27 * 86400}, 1, 1000, ${metode === "gopay" || metode === "bca" ? "midtrans" : "admin"}) RETURNING id`;
  await sql`INSERT INTO transaksi(order_id, user_id, nama_paket, jumlah, status, metode, dibuat, dibayar, langganan_id)
    VALUES (${`WA-${u.id}-${kini}-${urut}`}, ${u.id}, ${paket}, ${jumlah}, 'lunas', ${metode}, ${kini - 3 * 86400 + urut * 3600}, ${kini - 3 * 86400 + urut * 3600}, ${id})`;
};
await pelanggan("Budi", "Bisnis", 246000, "gopay");
await pelanggan("Sari", "Starter", 67000, "bca");
await pelanggan("Voucher", "Paket Voucher", 79000, "voucher");
for (const n of ["Gratis A", "Gratis B", "Gratis C"]) await pelanggan(n, "Pro", 1, "manual_transfer");
// Pembayaran lama (60 & 200 hari lalu): masuk "Semua waktu", tidak masuk "30 hari".
for (const [h, j] of [[60, 249000], [200, 99000]]) {
  const u = await P.buatAkun({ email: `lama${h}@contoh.test`, nama: `Lama ${h}`, password: PASS });
  await sql`UPDATE users SET created_at = ${kini - h * 86400} WHERE id = ${u.id}`;
  const [{ id }] = await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${u.id}, 'Bisnis', ${kini - h * 86400}, ${kini - (h - 30) * 86400}, 3, 3500, 'midtrans') RETURNING id`;
  await sql`INSERT INTO transaksi(order_id, user_id, nama_paket, jumlah, status, metode, dibuat, dibayar, langganan_id) VALUES (${`WA-L${h}`}, ${u.id}, 'Bisnis', ${j}, 'lunas', 'qris', ${kini - h * 86400}, ${kini - h * 86400}, ${id})`;
}
await sql`UPDATE users SET created_at = ${kini - 210 * 86400} WHERE id = ${admin.id}`;
for (let i = 0; i < 8; i++) await P.buatAkun({ email: `daftar${i}@contoh.test`, nama: `Daftar ${i}`, password: PASS });
await sql.end({ timeout: 2 });

// ---------- Server lokal ----------
const port = await portBebas();
const dasar = `http://127.0.0.1:${port}`;
const env = { ...process.env, NODE_ENV: "production", PORT: String(port), HOSTNAME: "127.0.0.1", APP_URL: dasar, HERMES_API_URL: "http://127.0.0.1:9", HERMES_API_KEY: "x" };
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
  await tidur(1400);
}
async function ukuran(lebar, hp) {
  await cdp("Emulation.setDeviceMetricsOverride", { width: lebar, height: hp ? 844 : 900, deviceScaleFactor: hp ? 2 : 1, mobile: hp });
}
async function foto(nama, { pilih, penuh = false } = {}) {
  await tidur(500);
  let clip;
  // Potongan per-elemen: header/tab lengket disembunyikan sementara supaya tidak tergambar di tengah potongan.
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
const tungguTeks = async (teks) => {
  for (let i = 0; i < 100; i++) {
    if (await evaluasi(`document.body.innerText.includes(${JSON.stringify(teks)})`)) return;
    await tidur(150);
  }
  throw new Error(`teks tidak muncul: ${teks}`);
};
const KPI = `document.querySelector('[data-tur="admin-kpi"]')`;

let jaringan = 0;
const galat = [];
pendengar.push((m) => {
  if (m.method === "Runtime.exceptionThrown") galat.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") galat.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
pendengar.push((m) => { if (m.method === "Network.requestWillBeSent" && !m.params.request.url.startsWith("data:")) jaringan++; });
const hasilUkur = [];
try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    await masuk("admin@contoh.test");
    await buka("/admin");
    await tungguTeks("Pendapatan ·");
    await evaluasi(`document.querySelectorAll('[class*="maskot"], [data-maskot]').forEach((e) => e.remove())`);
    await foto(`01-awal-semua-waktu-${akhiran}`);
    if (!hp) await foto(`01b-awal-semua-waktu-halaman-penuh-${akhiran}`, { penuh: true });
    for (const [i, [id, label]] of [["7", "7 hari"], ["30", "30 hari"], ["90", "90 hari"], ["bulan", "Bulan ini"], ["tahun", "Tahun ini"], ["semua", "Semua waktu"]].entries()) {
      await tidur(300);
      const n0 = jaringan;
      const ms = await evaluasi(`new Promise((ok) => {
        const a = [...document.querySelectorAll('nav[aria-label="Periode angka"] a')].find((x) => x.textContent.trim() === ${JSON.stringify(label)});
        const t0 = performance.now();
        a.click();
        const cek = () => document.querySelector('nav[aria-label="Periode angka"] a[aria-current="true"]')?.textContent.trim() === ${JSON.stringify(label)}
          ? requestAnimationFrame(() => requestAnimationFrame(() => ok(Math.round((performance.now() - t0) * 10) / 10)))
          : requestAnimationFrame(cek);
        cek();
      })`);
      await tidur(400);
      const info = await evaluasi(`(() => {
        const k = document.querySelector('[data-tur="admin-kpi"]').getBoundingClientRect();
        const kartu = [...document.querySelectorAll('[data-tur="admin-kpi"] > div')].filter((d) => d.offsetParent !== null || getComputedStyle(d).display === "contents").length;
        const label = document.querySelector('[data-tur="admin-kpi"]').innerText.split("
")[0];
        return { url: location.pathname + location.search, tinggiKartu: Math.round(k.height), panelTampil: kartu, label };
      })()`);
      hasilUkur.push({ layar: akhiran, periode: label, ms, permintaan: jaringan - n0, ...info });
      await evaluasi(`document.querySelectorAll('[class*="maskot"], [data-maskot]').forEach((e) => e.remove())`);
      await foto(`0${i + 2}-klik-${id}-${akhiran}`);
    }
    // Buka langsung ?periode=30 (tautan dibagikan): periode yang benar tampil dari server, tanpa kedip.
    await buka("/admin?periode=30");
    await tungguTeks("Pendapatan · 30 hari");
    await evaluasi(`document.querySelectorAll('[class*="maskot"], [data-maskot]').forEach((e) => e.remove())`);
    await foto(`08-buka-langsung-periode-30-${akhiran}`);
  }
  console.table(hasilUkur);
  console.log(galat.length ? `GALAT konsol (${galat.length}): ${galat.join(" | ")}` : "konsol bersih (tanpa galat/hidrasi)");
  writeFileSync(path.join(keluar, "ukur-klik.json"), JSON.stringify(hasilUkur, null, 2));
} finally {
  chrome.kill();
  server.kill();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

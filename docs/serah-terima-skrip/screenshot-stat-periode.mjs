// Screenshot filter periode statistik di detail nomor (/nomor/[id]) sebagai pengguna biasa: hari ini, kemarin, 7 hari,
// 30 hari, bulan ini, custom (kosong, berisi, di luar histori chat, galat). Build standalone lokal + PostgreSQL
// sementara + data contoh (bukan produksi).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-stat-periode");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-stat-periode");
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
const { tanggalWib } = await lib("src/lib/numbers.ts");
const { tambahDokumen } = await lib("src/lib/knowledge.ts");
const PN = await lib("src/lib/periode-nomor.ts");
const hariIni = tanggalWib();
const u = await P.buatAkun({ email: "shawarma@contoh.test", nama: "Suka Shawarma", password: PASS });
for (const x of ["dashboard", "nomor", "kontak", "baru:kontak-tersimpan", "katalog-pintar", "baru:katalog-pintar", "salin-katalog", "baru:salin-katalog"]) await P.tandaiTurSelesai(u.id, x);
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${u.id}, 'Bisnis', ${t - 20 * H}, ${t + 10 * H}, 3, 4000, 'admin')`;
const n = await tambahNomor("CS Suka Shawarma", u.id);
await sql`UPDATE numbers SET wa_id = '6285283524708', bot_aktif = true, created_at = ${t - 80 * H} WHERE id = ${n.id}`;
await tambahDokumen({ numberId: n.id, judul: "Menu & outlet", sumber: "teks", teks: "Suka Shawarma: shawarma ayam & sapi, 12 outlet, buka 10.00-22.00." });
// stats 75 hari: pola mingguan (akhir pekan ramai), AI membalas sekitar 85-95%.
for (let i = 0; i <= 75; i++) {
  const tg = PN.geserHari(hariIni, -i);
  const hariMinggu = new Date(`${tg}T00:00:00Z`).getUTCDay();
  const masuk = Math.round(95 + 40 * Math.sin(i / 4) + (hariMinggu === 0 || hariMinggu === 6 ? 45 : 0) + (i % 5) * 6);
  await sql`INSERT INTO stats(number_id, tanggal, masuk, dibalas) VALUES (${n.id}, ${tg}, ${masuk}, ${Math.round(masuk * (0.85 + (i % 4) * 0.03))})`;
}
// Percakapan 30 hari terakhir: 420 pelanggan, tiap pelanggan 1-3 hari aktif.
for (let c = 1; c <= 420; c++) {
  const hariAktif = [c % 30, (c * 7) % 30, (c * 13) % 30].slice(0, 1 + (c % 3));
  const akhir = Math.min(...hariAktif);
  const [p] = await sql`INSERT INTO percakapan(number_id, kunci, telepon, nama, cuplikan, masuk_n, bot_n, terakhir_pada)
    VALUES (${n.id}, ${"k" + c}, ${"62812" + String(1000000 + c)}, ${"Pelanggan " + c}, 'Kak, outlet terdekat di mana?', ${hariAktif.length * 2}, ${hariAktif.length * 2}, ${PN.awalWib(PN.geserHari(hariIni, -akhir)) + 12 * 3600})
    RETURNING id`;
  for (const h of hariAktif) {
    const w = PN.awalWib(PN.geserHari(hariIni, -h)) + (9 + (c % 12)) * 3600;
    // Kebanyakan dijawab AI; sebagian hanya dijawab admin dari HP; sedikit belum dijawab.
    const peranJawab = c % 11 === 0 ? null : c % 7 === 0 ? 2 : 1;
    await sql`INSERT INTO pesan_chat(percakapan_id, peran, teks, waktu) VALUES (${p.id}, 0, 'Halo kak', ${Math.min(w, t - 60)})`;
    if (peranJawab !== null) await sql`INSERT INTO pesan_chat(percakapan_id, peran, teks, waktu) VALUES (${p.id}, ${peranJawab}, 'Halo!', ${Math.min(w + 30, t - 30)})`;
  }
}
// Akun lama (dibuat sebelum fitur rilis) supaya pengumuman "Fitur baru" tampil di dasbor.
await sql`UPDATE users SET created_at = ${t - 80 * H} WHERE id = ${u.id}`;
// Prospek: sebagian chat dinilai AI hot / warm / cold (penilaian terakhir = waktu aktif terakhir).
await sql`UPDATE percakapan SET prospek = 1, minat = CASE WHEN id % 9 = 0 THEN 2 WHEN id % 4 = 1 THEN 1 ELSE 0 END, minat_pada = terakhir_pada
           WHERE number_id = ${n.id} AND id % 3 <> 2`;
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
  const isiTanggal = async (dari, sampai) =>
    evaluasi(`(() => {
      const [a, b] = document.querySelectorAll('input[type=date]');
      const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
      set(a, ${JSON.stringify(dari)}); set(b, ${JSON.stringify(sampai)});
    })()`);
  const bagian = `document.querySelector('section[aria-label="Statistik nomor ini"]')`;
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await cdp("Emulation.setDeviceMetricsOverride", hp ? { width: 390, height: 844, deviceScaleFactor: 2, mobile: true } : { width: lebar, height: 900, deviceScaleFactor: 1, mobile: false });
    await masuk("shawarma@contoh.test");
    if (!hp) {
      // Pengumuman fitur baru di dasbor -> tur sorotan di halaman nomor (sekali per akun, jadi hanya di putaran desktop).
      await buka("/dashboard");
      await tungguTeks("statistik nomor per periode");
      await foto(`00a-pengumuman-fitur-baru-${akhiran}`);
      await klikTeks("Mulai tur panduan");
      await tungguTeks("1. Pilih periode");
      await tidur(800);
      await foto(`00b-tur-langkah-1-${akhiran}`);
      await klikTeks("Lanjut");
      await tungguTeks("2. Angka ikut berubah");
      await tidur(800);
      await foto(`00c-tur-langkah-2-${akhiran}`);
    }
    await buka(`/nomor/${n.id}`);
    await tungguTeks("Pesan masuk hari ini");
    await foto(`01-layar-pertama-hari-ini-${akhiran}`);
    for (const [i, [label, nama]] of [["Kemarin", "kemarin"], ["7 hari", "7-hari"], ["30 hari", "30-hari"], ["Bulan ini", "bulan-ini"]].entries()) {
      await klikTeks(label);
      await tidur(400);
      await foto(`0${i + 2}-${nama}-${akhiran}`, { pilih: bagian });
    }
    await klikTeks("Custom");
    await tidur(400);
    await foto(`06-custom-belum-diterapkan-${akhiran}`, { pilih: bagian });
    await isiTanggal(PN.geserHari(hariIni, -16), PN.geserHari(hariIni, -3));
    await klikTeks("Terapkan");
    await tungguTeks("hari sebelumnya");
    await tidur(600);
    await foto(`07-custom-14-hari-${akhiran}`, { pilih: bagian });
    await isiTanggal(PN.geserHari(hariIni, -70), PN.geserHari(hariIni, -40));
    await klikTeks("Terapkan");
    await tungguTeks("Histori chat hanya");
    await tidur(600);
    await foto(`08-custom-di-luar-histori-chat-${akhiran}`, { pilih: bagian });
    await isiTanggal(PN.geserHari(hariIni, -400), hariIni);
    await klikTeks("Terapkan");
    await tungguTeks("Rentang paling panjang");
    await foto(`09-custom-galat-lebih-366-hari-${akhiran}`, { pilih: bagian });
    // Muat ulang tautan custom: angka diambil lagi otomatis.
    await buka(`/nomor/${n.id}?periode=custom&dari=${PN.geserHari(hariIni, -6)}&sampai=${hariIni}`);
    await tungguTeks("hari sebelumnya");
    await tidur(600);
    await foto(`10-tautan-custom-dimuat-ulang-${akhiran}`);
    await buka(`/nomor/${n.id}?periode=7`);
    await tungguTeks("Pesan masuk 7 hari");
    await foto(`11-halaman-penuh-7-hari-${akhiran}`, { penuh: true });
  }
} finally {
  chrome.kill();
  server.kill();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

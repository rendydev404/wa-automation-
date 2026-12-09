// Screenshot fitur Katalog Pintar (tab Katalog nomor): materi brosur/video/PDF per produk, form materi, sapaan pertama
// lead iklan, Telegram belum/sudah tersambung, kartu terkunci untuk akun tanpa izin, Uji bot mengirim materi, pengumuman
// fitur baru + panduan sorotan, dan sakelar izin di Admin › Pengguna. Build standalone lokal + PostgreSQL sementara +
// AI tiruan (bukan produksi, tanpa kredensial asli).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran> <folder media>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-katalog-pintar");
const media = path.resolve(process.argv[3] ?? "media");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-katalog-pintar");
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
const paket = (id) => sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${id}, 'Bisnis', ${t - 86400}, ${t + 30 * 86400}, 3, 4000, 'admin')`;
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Admin ChatGerCep", password: PASS });
await sql`UPDATE users SET peran = 'admin' WHERE id = ${admin.id}`;
for (const x of ["dashboard", "nomor", "admin"]) await P.tandaiTurSelesai(admin.id, x);

const griya = await P.buatAkun({ email: "griya@contoh.test", nama: "Griya Aster Properti", password: PASS });
for (const x of ["dashboard", "nomor"]) await P.tandaiTurSelesai(griya.id, x);
await paket(griya.id);
await sql`UPDATE users SET created_at = ${t - 60 * 86400} WHERE id = ${griya.id}`;
const nomor = await tambahNomor("Marketing Griya Aster", griya.id);
await sql`UPDATE numbers SET wa_id = '6281277778888', bot_aktif = true, katalog_pintar = true, created_at = ${t - 40 * 86400} WHERE id = ${nomor.id}`;
await tambahDokumen({ numberId: nomor.id, judul: "Usaha", sumber: "teks", teks: "Griya Aster Properti, developer perumahan di Cibitung & Bekasi. Kantor pemasaran buka 09.00-17.00. KPR bank BTN, BRI, Mandiri." });
const p1 = await KAT.simpanProduk(nomor.id, { nama: "Grand Aster Permata", harga: 450_000_000, deskripsi: "Tipe 36/72 & 45/90, 2 lantai, SHM", tersedia: true, foto: readFileSync(path.join(media, "lokasi.jpg")) });
const p2 = await KAT.simpanProduk(nomor.id, { nama: "Mega Aster 2", harga: 385_000_000, deskripsi: "Tipe 30/60, cluster baru dekat stasiun", tersedia: true });
await KAT.simpanProduk(nomor.id, { nama: "Aster Residence (Kavling)", harga: null, deskripsi: "Kavling siap bangun", tersedia: false });
const brosur1 = await KP.simpanMateri(nomor.id, { produkId: p1, topik: "Brosur", teks: "Brosur lengkap Grand Aster Permata: denah, spesifikasi, dan daftar harga terbaru.", berkas: pdfContoh("Brosur Grand Aster Permata"), namaAsli: "brosur-grand-aster.pdf" });
await KP.simpanMateri(nomor.id, { produkId: p1, topik: "Lokasi", teks: "5 menit dari pintu tol Cibitung, dekat sekolah, pasar, dan RS. Maps: https://maps.app.goo.gl/contoh", berkas: readFileSync(path.join(media, "lokasi.jpg")) });
const video1 = await KP.simpanMateri(nomor.id, { produkId: p1, topik: "Video ke lokasi", teks: "Rute dari gerbang tol sampai lokasi, durasi 4 menit.", berkas: readFileSync(path.join(media, "video.mp4")), namaAsli: "rute.mp4" });
await KP.simpanMateri(nomor.id, { produkId: p1, topik: "Skema cicilan", teks: "DP mulai 10%. Cicilan KPR mulai Rp2,9 juta/bulan (tenor 20 tahun). Simulasi detail via marketing." });
const brosur2 = await KP.simpanMateri(nomor.id, { produkId: p2, topik: "Brosur", teks: "", berkas: pdfContoh("Brosur Mega Aster 2"), namaAsli: "mega-aster-2.pdf" });
await sql`UPDATE produk_materi SET dikirim_n = 37 WHERE id = ${brosur1}`;
await sql`UPDATE produk_materi SET dikirim_n = 12 WHERE id = ${video1}`;
await KP.simpanSapaan(nomor.id, { aktif: true, cakupan: "iklan", teks: "Halo {nama}, terima kasih sudah menghubungi Griya Aster 🙏\nMau info perumahan yang mana nih?", pilihan: true, materi: [brosur1, brosur2] });
await sql`UPDATE sapaan_iklan SET terkirim_n = 128 WHERE number_id = ${nomor.id}`;
// Kedua: akun berbayar biasa (belum diizinkan) -> kartu Katalog Pintar terkunci.
const biasa = await P.buatAkun({ email: "laundry@contoh.test", nama: "Laundry Bersih", password: PASS });
for (const x of ["dashboard", "nomor"]) await P.tandaiTurSelesai(biasa.id, x);
await paket(biasa.id);
const nomorBiasa = await tambahNomor("Laundry Bersih", biasa.id);
await sql`UPDATE numbers SET wa_id = '6281299990000', bot_aktif = true WHERE id = ${nomorBiasa.id}`;
await tambahDokumen({ numberId: nomorBiasa.id, judul: "Usaha", sumber: "teks", teks: "Laundry Bersih. Cuci kering Rp7.000/kg." });
await KAT.simpanProduk(nomorBiasa.id, { nama: "Cuci kering setrika", harga: 7000, deskripsi: "per kg, 2 hari", tersedia: true });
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

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    const s = await sql2;
    await s`UPDATE users SET tg_chat_id = NULL, tg_nama = NULL, tur_selesai = array_remove(array_remove(tur_selesai, 'baru:katalog-pintar'), 'katalog-pintar') WHERE id = ${griya.id}`;
    await masuk("griya@contoh.test");
    // 1. Pengumuman fitur baru di dasbor (hanya untuk akun yang diizinkan).
    await buka("/dashboard");
    await tungguTeks("Katalog Pintar");
    await foto(`01-pengumuman-fitur-baru-dasbor-${akhiran}`);
    // 2. Panduan sorotan dari pengumuman: tiap langkah.
    await buka(`/nomor/${nomor.id}?tur=katalog-pintar#katalog`);
    await tungguTeks("Materi jawaban per produk");
    for (let i = 1; i <= 3; i++) {
      await tidur(700);
      await foto(`02-panduan-sorotan-langkah-${i}-${akhiran}`);
      await klikTeks(i < 3 ? "Lanjut" : "Mengerti", `document.querySelector('[role=dialog]')`);
    }
    // 3. Tab Katalog: halaman penuh, katalog berisi materi, sapaan, Telegram belum tersambung.
    await buka(`/nomor/${nomor.id}#katalog`);
    await tungguTeks("Materi jawaban");
    await foto(`03-tab-katalog-halaman-penuh-${akhiran}`, { penuh: true });
    await foto(`04-katalog-produk-dengan-materi-${akhiran}`, { pilih: kartu("Katalog produk") });
    // 4. Form materi baru (topik saran + lampiran).
    await klikTeks("Tambah", `${kartu("Katalog produk")}.querySelectorAll('[data-tur="katalog-pintar-materi"]')[1]`);
    await tungguTeks("Materi baru");
    await foto(`05-form-materi-baru-${akhiran}`, { pilih: `${kartu("Katalog produk")}.querySelector("form")` });
    await klikTeks("Batal", `${kartu("Katalog produk")}.querySelector("form")`);
    // 5. Ubah materi video (pratinjau video yang sudah diunggah).
    await evaluasi(`${kartu("Katalog produk")}.querySelector('[aria-label="Ubah Video ke lokasi"]').click()`);
    await tungguTeks("Ubah materi");
    await tidur(800);
    await foto(`06-ubah-materi-video-${akhiran}`, { pilih: `${kartu("Katalog produk")}.querySelector("form")` });
    await klikTeks("Batal", `${kartu("Katalog produk")}.querySelector("form")`);
    // 6. Sapaan pertama lead (aktif, dengan pratinjau WhatsApp) & Telegram belum tersambung.
    await foto(`07-sapaan-pertama-lead-${akhiran}`, { pilih: kartu("Sapaan pertama lead") });
    await foto(`08-telegram-belum-tersambung-${akhiran}`, { pilih: kartu("Notifikasi prospek ke Telegram") });
    // 7. Telegram tersambung (setelah pengguna menekan Start di Telegram).
    await s`UPDATE users SET tg_chat_id = 777001, tg_nama = 'Rendy Marketing', notif_prospek = 1 WHERE id = ${griya.id}`;
    await buka(`/nomor/${nomor.id}#katalog`);
    await tungguTeks("Tersambung");
    await foto(`09-telegram-tersambung-${akhiran}`, { pilih: kartu("Notifikasi prospek ke Telegram") });
    // 8. Uji bot: AI mengirim brosur (PDF) lalu video, persis urutan di WhatsApp.
    await buka(`/nomor/${nomor.id}#uji-bot`);
    await tidur(600);
    const ketik = async (v) => {
      await evaluasi(`(() => { const chat = [...document.querySelectorAll("[aria-live=polite][data-analitik-privat]")].find((x) => x.offsetParent !== null); const el = chat.parentElement.querySelector("form input:not([type=file]):not([type=hidden])"); const set = Object.getOwnPropertyDescriptor(el.constructor.prototype, "value").set; set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event("input", { bubbles: true })); el.form.requestSubmit(); })()`);
    };
    await ketik("Kak minta brosur Grand Aster Permata dong");
    await tungguTeks("Grand Aster Permata - Brosur.pdf");
    await ketik("ada video rute ke lokasinya?");
    await tungguTeks("video rute ke lokasi");
    await tidur(1200);
    await foto(`10-uji-bot-kirim-brosur-dan-video-${akhiran}`, { pilih: `[...document.querySelectorAll("[aria-live=polite][data-analitik-privat]")].find((x) => x.offsetParent !== null).parentElement` });
    // 9. Akun berbayar yang belum diizinkan: kartu Katalog Pintar terkunci.
    await masuk("laundry@contoh.test");
    await buka(`/nomor/${nomorBiasa.id}#katalog`);
    await tungguTeks("Perlu diaktifkan");
    await foto(`11-akun-belum-diizinkan-terkunci-${akhiran}`, { pilih: kartu("Katalog Pintar") });
    // 10. Admin › Pengguna: sakelar izin Katalog Pintar.
    await masuk("admin@contoh.test");
    await buka(`/admin/pengguna/${biasa.id}#pengaturan`);
    await tungguTeks("Katalog Pintar");
    await foto(`12-admin-izin-katalog-pintar-mati-${akhiran}`, { pilih: kartu("Katalog Pintar") });
    await evaluasi(`${kartu("Katalog Pintar")}.querySelector("[role=switch]").click()`);
    await tungguTeks("Katalog Pintar diizinkan");
    await foto(`13-admin-izin-katalog-pintar-diizinkan-${akhiran}`, { pilih: kartu("Katalog Pintar") });
    await s`UPDATE numbers SET katalog_pintar = false WHERE user_id = ${biasa.id}`;
  }
} finally {
  chrome.kill();
  server.kill();
  ai.close();
  await (await sql2).end({ timeout: 2 }).catch(() => {});
  await pg.berhenti().catch(() => {});
}
process.exit(0);

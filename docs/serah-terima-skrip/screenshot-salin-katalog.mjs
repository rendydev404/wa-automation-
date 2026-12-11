// Screenshot "Salin katalog ke nomor lain": tombol di tab Katalog, dialog pilih nomor & produk, peringatan produk yang
// sudah ada (lewati/perbarui), hasil salin, katalog nomor tujuan, salin satu produk, tur sorotan & kartu "Fitur baru".
// Build standalone lokal + PostgreSQL sementara + AI tiruan (bukan produksi, tanpa kredensial asli).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-salin-katalog");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-salin-katalog");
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

// ---------- Data contoh: satu akun, tiga nomor ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const griya = await P.buatAkun({ email: "griya@contoh.test", nama: "Griya Aster Properti", password: PASS });
for (const x of ["dashboard", "nomor", "katalog-pintar", "baru:katalog-pintar", "kontak", "baru:kontak-tersimpan"]) await P.tandaiTurSelesai(griya.id, x);
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${griya.id}, 'Bisnis', ${t - 86400}, ${t + 30 * 86400}, 3, 4000, 'admin')`;
await sql`UPDATE users SET created_at = ${t - 60 * 86400} WHERE id = ${griya.id}`;
const asal = await tambahNomor("Marketing Griya Aster", griya.id);
const cirebon = await tambahNomor("CS Cirebon", griya.id);
const bekasi = await tambahNomor("Admin Bekasi", griya.id);
for (const [n, wa, pintar] of [[asal, "6281277778888", true], [cirebon, "6281311112222", true], [bekasi, "6285733334444", false]]) {
  await sql`UPDATE numbers SET wa_id = ${wa}, bot_aktif = true, katalog_pintar = ${pintar}, created_at = ${t - 40 * 86400} WHERE id = ${n.id}`;
  await tambahDokumen({ numberId: n.id, judul: "Usaha", sumber: "teks", teks: "Griya Aster Properti, developer perumahan subsidi di Cirebon." });
}
const fotoA = new Uint8Array(readFileSync(path.join(akar, "public/og.jpg")));
const gambar = new Uint8Array(readFileSync(path.join(akar, "public/panduan/02-dashboard-tambah-nomor-900.webp")));
const pdf = new TextEncoder().encode("%PDF-1.4\n% brosur contoh\n" + "x".repeat(4000));
const p1 = await KAT.simpanProduk(asal.id, { nama: "Grand Aster Permata Kota Cirebon", harga: 500_000, deskripsi: "GRAND ASTER PERMATA KOTA CIREBON. Rumah subsidi type 30/60 bonus meja wastafel, meja kompor, sanyo dan tembok keliling", tersedia: true, foto: fotoA });
const materi1 = [
  ["Brosur", "Material berkualitas dan Desain American Classic. Di Elang Group Property Full bata merah ya, yang pasti kokoh.", gambar, "brosur.webp"],
  ["Lokasi", "Lokasi sangat strategis: Dekat dengan Masjid Jami Utama hanya 2 menit. Dekat dengan SDIT Muhammadiyah hanya 2 menit.", null, null],
  ["Denah & tipe", "Denahnya type 30/60 ya ka, dengan 2 kamar tidur, 1 kamar mandi di posisi belakang, ruang keluarga/ruang tamu.", gambar, "denah.webp"],
  ["Skema cicilan", "Skema cicilannya flat sampai lunas ya kak, jadi makin ringan tahun yang akan datang.", gambar, "cicilan.webp"],
  ["Keunggulan Bata Merah dan Kontur Tanah Tinggi", "Di Grand Aster Permata pakai Bata Merah ya kak, rumah subsidi kebanyakan sekarang pakai bata hebel.", null, null],
  ["Biaya serah terima kunci all in atau DP", "Untuk total biaya pengeluaran di Blok 30/14 Grand Aster Permata yaitu: 1. Uang serah terima kunci/akad = 30.000.000", pdf, "biaya-serah-terima.pdf"],
];
for (const [topik, teks, berkas, namaAsli] of materi1) await KP.simpanMateri(asal.id, { produkId: p1, topik, teks, berkas: berkas ?? undefined, namaAsli });
const p2 = await KAT.simpanProduk(asal.id, { nama: "Mega Aster 2 Megu Cilik", harga: 500_000, deskripsi: "RUMAH SUBSIDI CIREBON !!! MEGA ASTER 2 MEGU CILIK. Info Updatenya banyak BONUS. Free Sanyo Terinstalasi", tersedia: true, foto: fotoA });
await KP.simpanMateri(asal.id, { produkId: p2, topik: "Brosur", teks: "Brosur Mega Aster 2", berkas: gambar, namaAsli: "brosur-mega.webp" });
await KP.simpanMateri(asal.id, { produkId: p2, topik: "Lokasi", teks: "Megu Cilik, Weru, Cirebon." });
await KAT.simpanProduk(asal.id, { nama: "Kavling Siap Bangun Plered", harga: 85_000_000, deskripsi: "Luas 72 m², SHM pecah per kavling", tersedia: true, foto: null });
// Nomor Bekasi sudah punya produk yang namanya sama: untuk peringatan "Sudah ada".
await KAT.simpanProduk(bekasi.id, { nama: "Mega Aster 2 Megu Cilik", harga: 450_000, deskripsi: "Versi lama", tersedia: true, foto: null });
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
      ? `Ada Kak, ini video rute ke lokasi Grand Aster Permata 👇\n`
      : `Siap Kak, ini brosur Grand Aster Permata ya 👇 Kalau mau survei lokasi, kabari saja hari & jamnya.\n`;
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
const dialog = `document.querySelector("dialog[open]")`;
const klikLabel = (teks) => evaluasi(`(() => { const l = [...${dialog}.querySelectorAll("label")].find((x) => x.textContent.includes(${JSON.stringify(teks)})); if (!l) return false; l.click(); return true; })()`);
const fotoDialog = (nama) => foto(nama, { pilih: dialog });
const tungguDialog = async (teks) => {
  for (let i = 0; i < 80; i++) {
    if (await evaluasi(`!!${dialog}?.innerText.includes(${JSON.stringify(teks)})`)) return;
    await tidur(150);
  }
  throw new Error(`teks dialog tidak muncul: ${teks}`);
};
const fotoLayar = async (nama) => {
  await tidur(400);
  const { data } = await cdp("Page.captureScreenshot", { format: "png" });
  writeFileSync(path.join(keluar, `${nama}.png`), Buffer.from(data, "base64"));
  console.log(`  foto ${nama}.png`);
};

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    const s = await sql2;
    // Kembalikan keadaan awal tiap ukuran layar.
    await s`DELETE FROM produk WHERE number_id = ${cirebon.id}`;
    await s`DELETE FROM produk WHERE number_id = ${bekasi.id} AND nama <> 'Mega Aster 2 Megu Cilik'`;
    await s`UPDATE produk SET harga = 450000, deskripsi = 'Versi lama' WHERE number_id = ${bekasi.id}`;
    await s`UPDATE users SET tur_selesai = array_remove(array_remove(tur_selesai, 'salin-katalog'), 'baru:salin-katalog') WHERE id = ${griya.id}`;
    await masuk("griya@contoh.test");

    // 1. Kartu "Fitur baru" di dasbor.
    await buka("/dashboard");
    await tungguTeks("salin katalog ke nomor WhatsApp lain");
    await fotoLayar(`01-dasbor-kartu-fitur-baru-${akhiran}`);
    // 2. Tur sorotan dari tombol pengumuman.
    await buka(`/nomor/${asal.id}?tur=salin-katalog#katalog`);
    await tidur(2200);
    await fotoLayar(`02-tur-sorotan-tombol-salin-${akhiran}`);
    await klikTeks("Lanjut");
    await tidur(900);
    await fotoLayar(`03-tur-sorotan-ikon-salin-satu-${akhiran}`);
    await klikTeks("Mengerti");
    await tidur(600);

    // 3. Tab Katalog: tombol "Salin ke nomor lain" + ikon salin di tiap produk.
    await buka(`/nomor/${asal.id}#katalog`);
    await tungguTeks("Grand Aster Permata");
    await foto(`04-katalog-tombol-salin-${akhiran}`, { pilih: kartu("Katalog produk") });

    // 4. Dialog: semua produk terpilih, nomor tujuan belum dipilih.
    await klikTeks("Salin ke nomor lain");
    await tungguDialog("CS Cirebon");
    await fotoDialog(`05-dialog-awal-${akhiran}`);
    await fotoLayar(`05b-dialog-awal-layar-${akhiran}`);
    // 5. Pilih dua nomor: Bekasi punya produk bernama sama & belum Katalog Pintar.
    await klikLabel("CS Cirebon");
    await klikLabel("Admin Bekasi");
    await tidur(300);
    await fotoDialog(`06-dialog-dua-nomor-sudah-ada-${akhiran}`);
    await evaluasi(`${dialog}.querySelector(".overflow-y-auto").scrollTo(0, 99999)`);
    await fotoLayar(`07-dialog-digulir-pilihan-lewati-perbarui-${akhiran}`);
    await klikLabel("Perbarui");
    await tidur(200);
    await fotoLayar(`08-dialog-pilih-perbarui-${akhiran}`);
    // 6. Salin → hasil per nomor.
    await klikTeks("Salin sekarang", dialog);
    await tungguDialog("Berhasil:");
    await fotoDialog(`09-hasil-salin-${akhiran}`);
    await klikTeks("Selesai", dialog);
    await tidur(500);

    // 7. Katalog nomor tujuan (CS Cirebon): produk + materi tersalin.
    await buka(`/nomor/${cirebon.id}#katalog`);
    await tungguTeks("Grand Aster Permata");
    await foto(`10-katalog-nomor-tujuan-cirebon-${akhiran}`, { pilih: kartu("Katalog produk") });
    await buka(`/nomor/${bekasi.id}#katalog`);
    await tungguTeks("Kavling Siap Bangun");
    await foto(`11-katalog-nomor-tujuan-bekasi-tanpa-materi-${akhiran}`, { pilih: kartu("Katalog produk") });

    // 8. Salin satu produk dari ikon di barisnya: hanya produk itu yang tercentang, dan "Sudah ada" di tujuan.
    await buka(`/nomor/${asal.id}#katalog`);
    await tungguTeks("Kavling Siap Bangun");
    await evaluasi(`document.querySelector('[aria-label^="Salin Kavling"]').click()`);
    await tungguDialog("CS Cirebon");
    await klikLabel("CS Cirebon");
    await tidur(300);
    await fotoDialog(`12-salin-satu-produk-${akhiran}`);
    await klikTeks("Batal", dialog);
    await tidur(300);
  }

} finally {
  chrome.kill();
  server.kill();
  ai.close();
  await (await sql2).end({ timeout: 2 }).catch(() => {});
  await pg.berhenti().catch(() => {});
}
process.exit(0);

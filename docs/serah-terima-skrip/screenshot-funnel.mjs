// Screenshot Funnel Lead: kartu izin per nomor di Admin › Pengguna, kartu "Fitur baru" di dasbor, tab Funnel (rekap per
// tahap, saring tahap, periode, koreksi manual, ubah nama tahap, tur sorotan, kosong vs berisi), plus contoh CSV ekspor.
// Build standalone lokal + PostgreSQL sementara + AI tiruan (bukan produksi, tanpa kredensial asli).
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-funnel");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-funnel");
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
const { catatPesan } = await lib("src/lib/percakapan.ts");
const sql = await db();

// ---------- Data contoh: admin + akun les gitar (2 nomor: satu Funnel berisi, satu Funnel kosong) + nomor tanpa izin ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Admin", password: PASS, peran: "admin" });
const les = await P.buatAkun({ email: "les@contoh.test", nama: "Les Gitar Online", password: PASS });
for (const x of ["dashboard", "nomor", "admin", "kontak", "baru:kontak-tersimpan", "katalog-pintar", "baru:katalog-pintar", "salin-katalog", "baru:salin-katalog"]) {
  await P.tandaiTurSelesai(admin.id, x);
  await P.tandaiTurSelesai(les.id, x);
}
await sql`INSERT INTO langganan(user_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${les.id}, 'Bisnis', ${t - 86400}, ${t + 30 * 86400}, 3, 4000, 'admin')`;
await sql`UPDATE users SET created_at = ${t - 60 * 86400} WHERE id = ${les.id}`;
const cs = await tambahNomor("CS Les Gitar", les.id);
const cabang = await tambahNomor("Admin Cabang Bandung", les.id);
const lain = await tambahNomor("Nomor Pribadi", les.id);
for (const [n, wa] of [[cs, "6281288887777"], [cabang, "6281399990000"], [lain, "6285711112222"]]) {
  await sql`UPDATE numbers SET wa_id = ${wa}, bot_aktif = true, created_at = ${t - 40 * 86400} WHERE id = ${n.id}`;
  await tambahDokumen({ numberId: n.id, judul: "Usaha", sumber: "teks", teks: "Lesgitaronline.id: les gitar online privat untuk anak & dewasa. Free trial 30 menit." });
}

// Lead CS Les Gitar: 30 hari terakhir 61 Inquiry, 9 Consultation, 6 Trial, 2 Paid (contoh dari klien) + 14 lead lama.
const DEPAN = ["Rina", "Andi", "Siti", "Budi", "Dewi", "Fajar", "Putri", "Rizky", "Ayu", "Dimas", "Nadia", "Yoga", "Intan", "Bagus", "Laras", "Reza", "Maya", "Arif", "Sekar", "Ilham", "Tari", "Galih", "Wulan", "Hendra"];
const BELAKANG = ["Pratama", "Saputra", "Lestari", "Wijaya", "Hidayat", "Kusuma", "Nugroho", "Permata", "Santoso", "Ramadhan", "Anggraini", "Setiawan"];
const CUPLIKAN = ["Halo kak, mau tanya les gitar untuk anak umur 9 tahun", "Berapa biaya per bulannya kak?", "Bisa jadwal sabtu pagi?", "Saya pemula banget, bisa ikut?", "Sudah transfer ya kak", "Oke kak, trial hari Kamis jam 4 sore", "Gitar akustik atau listrik kak?", "Info kelas online"];
let no = 0;
const lead = async (tahap, hariLalu, o = {}) => {
  no += 1;
  const kunci = `ss-funnel-${no}`;
  const nama = `${DEPAN[no % DEPAN.length]} ${BELAKANG[(no * 7) % BELAKANG.length]}`;
  const telepon = `62812${String(30000000 + no * 7919).slice(0, 8)}`;
  const t1 = Math.round(t - hariLalu * 86400 - (no % 7) * 3600);
  const pada = [t1, tahap >= 2 ? t1 + 3600 * 5 : null, tahap >= 3 ? t1 + 86400 : null, tahap >= 4 ? t1 + 3 * 86400 : null];
  if (hariLalu <= 30) {
    const minat = tahap >= 3 ? 2 : tahap === 2 ? 1 : no % 3 === 0 ? 1 : 0;
    await sql`INSERT INTO percakapan (number_id, kunci, telepon, nama, cuplikan, pengirim_akhir, masuk_n, bot_n, terakhir_pada, masuk_pada, prospek, minat, minat_pada)
              VALUES (${cs.id}, ${kunci}, ${telepon}, ${nama}, ${CUPLIKAN[no % CUPLIKAN.length]}, 1, ${2 + tahap}, ${2 + tahap}, ${t1 + 7200}, ${t1 + 3600}, 1, ${minat}, ${t - 3600})`;
  }
  await sql`INSERT INTO funnel (kunci, number_id, telepon, nama, tahap, otomatis, tahap1_pada, tahap2_pada, tahap3_pada, tahap4_pada, diubah)
            VALUES (${kunci}, ${cs.id}, ${telepon}, ${nama}, ${tahap}, ${o.manual ? false : true}, ${pada[0]}, ${pada[1]}, ${pada[2]}, ${pada[3]}, ${t1 + 7200})`;
  return kunci;
};
for (let i = 0; i < 61; i++) await lead(1, (i * 29) / 61);
for (let i = 0; i < 9; i++) await lead(2, 1 + i * 3, { manual: i === 4 });
for (let i = 0; i < 5; i++) await lead(3, 2 + i * 4); // + Bu Rina di bawah = 6 Trial
for (let i = 0; i < 2; i++) await lead(4, 6 + i * 9);
for (let i = 0; i < 14; i++) await lead(i < 8 ? 1 : i < 11 ? 2 : i < 13 ? 3 : 4, 35 + i * 4);
// Satu chat dengan isi lengkap untuk contoh CSV riwayat chat.
const kRina = "ss-funnel-chat";
const tc = t - 2 * 86400;
await catatPesan({ numberId: cs.id, kunci: kRina, peran: 0, teks: "Halo kak, mau tanya les gitar untuk anak umur 9 tahun", waktu: tc, telepon: "6281234560001", nama: "Bu Rina, Bandung" });
await catatPesan({ numberId: cs.id, kunci: kRina, peran: 1, teks: "Halo Kak, boleh banget 😊 Anaknya sudah pernah main gitar atau baru mulai?\n<nilai>prospek</nilai><minat>hangat</minat><tahap>1</tahap>", waktu: tc + 40 });
await catatPesan({ numberId: cs.id, kunci: kRina, peran: 0, teks: "Baru mulai kak, maunya hari Sabtu pagi", waktu: tc + 300 });
await catatPesan({ numberId: cs.id, kunci: kRina, peran: 1, teks: "Siap Kak, Sabtu jam 09.00 ada slot free trial 30 menit. Mau saya jadwalkan?\n<nilai>prospek</nilai><minat>panas</minat><tahap>2</tahap>", waktu: tc + 340 });
await catatPesan({ numberId: cs.id, kunci: kRina, peran: 0, teks: "Boleh kak, Sabtu jam 9 ya", waktu: tc + 900 });
await sql`UPDATE percakapan SET prospek = 1, minat = 2, minat_pada = ${t - 3600} WHERE kunci = ${kRina}`;
await sql`INSERT INTO funnel (kunci, number_id, telepon, nama, tahap, otomatis, tahap1_pada, tahap2_pada, tahap3_pada, diubah)
          VALUES (${kRina}, ${cs.id}, '6281234560001', 'Bu Rina, Bandung', 3, true, ${tc}, ${tc + 340}, ${tc + 900}, ${tc + 900})`;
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

const pilihTahap = (nama) => evaluasi(`(() => { const b = [...document.querySelectorAll('[data-tur="funnel-tahap"] button')].find((x) => x.textContent.includes(${JSON.stringify(nama)})); b?.click(); return !!b; })()`);
const panel = kartu("Funnel Lead");

try {
  for (const [lebar, hp, akhiran] of [[1440, false, "desktop"], [390, true, "hp"]]) {
    await ukuran(lebar, hp);
    const s = await sql2;
    await s`UPDATE users SET tur_selesai = array_remove(array_remove(tur_selesai, 'funnel'), 'baru:funnel') WHERE id = ${les.id}`;

    // 1. Admin › Pengguna › tab Pengaturan: kartu Funnel Lead (belum diizinkan, lalu dua nomor diizinkan).
    await masuk("admin@contoh.test");
    await buka(`/admin/pengguna/${les.id}#pengaturan`);
    await tungguTeks("Funnel Lead");
    const saklar = (label) => evaluasi(`(() => { const b = document.querySelector('[aria-label="Izinkan Funnel Lead untuk ${label}"]'); b?.click(); return !!b; })()`);
    const nyala = (label) => evaluasi(`document.querySelector('[aria-label="Izinkan Funnel Lead untuk ${label}"]')?.getAttribute("aria-checked") === "true"`);
    // Putaran kedua (HP): izin dari putaran pertama dicabut lewat UI yang sama, supaya keadaan awalnya sama.
    for (const l of ["CS Les Gitar", "Admin Cabang Bandung"]) if (await nyala(l)) (await saklar(l), await tidur(1200));
    await buka(`/admin/pengguna/${les.id}#pengaturan`);
    await tungguTeks("Funnel Lead");
    await foto(`01-admin-kartu-funnel-awal-${akhiran}`, { pilih: kartu("Funnel Lead") });
    await saklar("CS Les Gitar");
    await tidur(1200);
    await saklar("Admin Cabang Bandung");
    await tidur(1200);
    await foto(`02-admin-dua-nomor-diizinkan-${akhiran}`, { pilih: kartu("Funnel Lead") });
    await fotoLayar(`02b-admin-pengaturan-layar-${akhiran}`);

    // 2. Pengguna: kartu "Fitur baru" di dasbor.
    await masuk("les@contoh.test");
    await evaluasi("sessionStorage.clear()"); // kartu "nanti saja" dari putaran sebelumnya
    await buka("/dashboard");
    await tungguTeks("Funnel Lead");
    await fotoLayar(`03-dasbor-kartu-fitur-baru-${akhiran}`);

    // 3. Tur sorotan dari tombol pengumuman.
    await buka(`/nomor/${cs.id}?tur=funnel#funnel`);
    await tidur(2600);
    await fotoLayar(`04-tur-1-jumlah-per-tahap-${akhiran}`);
    await klikTeks("Lanjut");
    await tidur(900);
    await fotoLayar(`05-tur-2-koreksi-${akhiran}`);
    await klikTeks("Lanjut");
    await tidur(900);
    await fotoLayar(`06-tur-3-ekspor-${akhiran}`);
    await klikTeks("Mengerti");
    await tidur(600);

    // 4. Tab Funnel berisi: 30 hari (61 / 9 / 6 / 2), seluruh panel + layar atas.
    await buka(`/nomor/${cs.id}#funnel`);
    await tungguTeks("Ekspor laporan");
    await fotoLayar(`07-tab-funnel-layar-atas-${akhiran}`);
    await foto(`08-tab-funnel-panel-penuh-${akhiran}`, { pilih: panel });
    await foto(`08b-kotak-ekspor-excel-pdf-csv-${akhiran}`, { pilih: `document.querySelector('[data-tur="funnel-ekspor"]')` });

    // 5. Saring satu tahap (Trial) & periode "Semua".
    await pilihTahap("Trial");
    await tungguTeks("Semua tahap");
    await tidur(600);
    await foto(`09-saring-tahap-trial-${akhiran}`, { pilih: panel });
    await pilihTahap("Trial");
    await klikTeks("Semua", panel);
    await tidur(1200);
    await foto(`10-periode-semua-${akhiran}`, { pilih: `${panel}.querySelector('[data-tur="funnel-tahap"]')` });

    // 6. Koreksi manual: kontak Bu Rina dari Trial ke Paid.
    await klikTeks("30 hari", panel);
    await tidur(1000);
    await evaluasi(`(() => { const li = [...document.querySelectorAll('[data-tur="funnel-kontak"] li')].find((x) => x.textContent.includes("Bu Rina")); const sel = li.querySelector("select"); Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value").set.call(sel, "4"); sel.dispatchEvent(new Event("change", { bubbles: true })); })()`);
    await tidur(1500);
    await foto(`11-koreksi-manual-ke-paid-${akhiran}`, { pilih: `${panel}.querySelector('[data-tur="funnel-kontak"]')` });
    await s`UPDATE funnel SET tahap = 3, otomatis = true, tahap4_pada = NULL WHERE kunci = 'ss-funnel-chat'`;

    // 7. Ubah nama tahap (form terbuka, lalu tersimpan).
    await klikTeks("Ubah", panel);
    await tidur(400);
    await isiInput(`${panel}.querySelectorAll("form input")[2]`, "Free trial");
    await foto(`12-ubah-nama-tahap-form-${akhiran}`, { pilih: `${panel}.querySelector("form").closest(".rounded-xl")` });
    await klikTeks("Simpan", panel);
    await tungguTeks("Free trial →");
    await tidur(400);
    await foto(`13-nama-tahap-tersimpan-${akhiran}`, { pilih: panel });
    // Kembalikan nama bawaan lewat API yang sama (cache nomor di server ikut segar).
    await evaluasi(`fetch("/api/funnel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number_id: ${cs.id}, aksi: "nama", nama: [] }) }).then((r) => r.status)`);

    // 8. Nomor dengan Funnel diizinkan tapi belum ada lead (kosong) & nomor tanpa izin (tanpa tab Funnel).
    await buka(`/nomor/${cabang.id}#funnel`);
    await tungguTeks("Belum ada lead");
    await foto(`14-funnel-kosong-${akhiran}`, { pilih: kartu("Funnel Lead") });
    await buka(`/nomor/${lain.id}`);
    await tidur(800);
    await foto(`15-nomor-tanpa-izin-tanpa-tab-funnel-${akhiran}`, { pilih: `document.querySelector('[role="tablist"]')` });
  }

  // Contoh berkas ekspor, diunduh lewat sesi pengguna dari server lokal (persis tombolnya), disimpan apa adanya.
  for (const [jenis, nama, q] of [["excel", "laporan.xlsx", ""], ["pdf", "laporan-30-hari.pdf", "&hari=30&tahap=0"], ["kontak", "kontak.csv", ""], ["pesan", "riwayat-chat.csv", ""]]) {
    const r = await evaluasi(`fetch("/api/funnel/ekspor?nomor=${cs.id}&jenis=${jenis}${q}").then(async (r) => { const b = new Uint8Array(await r.arrayBuffer()); let s = ""; for (let i = 0; i < b.length; i += 32768) s += String.fromCharCode(...b.subarray(i, i + 32768)); return { ms: 0, tipe: r.headers.get("content-type"), b64: btoa(s) }; })`);
    const buf = Buffer.from(r.b64, "base64");
    writeFileSync(path.join(keluar, `contoh-ekspor-${nama}`), buf);
    console.log(`  unduh contoh-ekspor-${nama} (${(buf.length / 1024).toFixed(0)} KB, ${r.tipe})`);
  }
} finally {
  chrome.kill();
  server.kill();
  ai.close();
  await (await sql2).end({ timeout: 2 }).catch(() => {});
  await pg.berhenti().catch(() => {});
}
process.exit(0);

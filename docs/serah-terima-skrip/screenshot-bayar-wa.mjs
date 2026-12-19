// Screenshot nomor WhatsApp wajib saat bayar, tautan bayar tanpa login (/b/{kode}), template CRM bertombol, dan aktivitas akun.
// Alur bayar dijalankan sungguhan di peramban dengan Midtrans & SendWia tiruan + PostgreSQL sementara; bukan produksi.
// Pakai dari akar proyek (setelah `next build`): node --import ./uji/loader.mjs <skrip ini> <folder keluaran>
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const akar = process.cwd();
const keluar = path.resolve(process.argv[2] ?? "screenshot-bayar-wa");
mkdirSync(keluar, { recursive: true });
const tmp = path.join(os.tmpdir(), "wa-ss-bayar-wa");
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
const { eventSendwia, mulaiSendwia } = await lib("uji/sendwia-tiruan.mjs");
const { st, url: urlSendwia } = await mulaiSendwia();

// ---------- Midtrans tiruan ----------
// Server lokal memanggil alamat sandbox Midtrans; --import tiruan.mjs membelokkannya ke sini. Tidak ada jaringan keluar.
const { createServer } = await import("node:http");
const dunia = new Map();
const midtrans = createServer(async (req, res) => {
  let b = "";
  for await (const c of req) b += c;
  const jawab = (kode, x) => (res.writeHead(kode, { "content-type": "application/json" }), res.end(JSON.stringify(x)));
  if (req.url.endsWith("/charge")) {
    const j = JSON.parse(b);
    const o = j.transaction_details;
    dunia.set(o.order_id, { status: "pending", jumlah: o.gross_amount });
    const expiry_time = new Date(Date.now() + 1440 * 60_000 + 7 * 3600_000).toISOString().slice(0, 19).replace("T", " ");
    return jawab(200, { status_code: "201", transaction_status: "pending", qr_string: `00020101021226610014COM.GO-JEK.WWW01189360091430000000000210G0000000000303UMI51440014ID.CO.QRIS.WWW0215ID10200000000000303UMI5204581253033605802ID5910ChatGerCep6007JAKARTA${o.order_id}`, expiry_time, va_numbers: [{ bank: "bni", va_number: "9881234567890123" }] });
  }
  const m = /\/v2\/([^/]+)\/(status|cancel)/.exec(req.url);
  const d = m && dunia.get(decodeURIComponent(m[1]));
  if (!d) return jawab(404, { status_code: "404" });
  if (m[2] === "cancel") d.status = "cancel";
  jawab(200, { status_code: "200", order_id: decodeURIComponent(m[1]), transaction_status: d.status, gross_amount: `${d.jumlah}.00`, payment_type: "qris" });
});
await new Promise((ok) => midtrans.listen(0, "127.0.0.1", ok));
writeFileSync(path.join(tmp, "tiruan.mjs"), `const asli = globalThis.fetch;
globalThis.fetch = (u, o) => { const s = String(u?.url ?? u); return /^https:\\/\\/(api|app)\\.sandbox\\.midtrans\\.com/.test(s) ? asli(s.replace(/^https:\\/\\/[^/]+/, "http://127.0.0.1:${midtrans.address().port}"), o) : asli(u, o); };`);

// ---------- Data contoh ----------
const PASS = "Rahasia-uji-2026";
const t = sekarang();
const H = 86400;
const admin = await P.buatAkun({ email: "admin@contoh.test", nama: "Rendi", password: PASS });
await sql`UPDATE users SET peran = 'admin' WHERE id = ${admin.id}`;
const { setSetting } = await lib("src/lib/db.ts");
await setSetting("kuota_percobaan_ulang", "sekali");
await setSetting("kuota_percobaan_hari", "3");
const L = await lib("src/lib/langganan.ts");
const TB = await lib("src/lib/tautan-bayar.ts");
const paket = (await L.daftarPaket()).filter((p) => p.aktif && p.harga > 0);
const starter = paket[0];
const [cs] = await sql`INSERT INTO numbers(sesi, label, created_at, wa_id) VALUES ('cs-contoh', 'GercepBot', ${t}, '62895354873838') RETURNING id`;
await setSetting("followup", JSON.stringify({ nomorId: cs.id }));
let urut = 0;
const jejak = (id, jenis, detail, lalu) => sql`INSERT INTO jejak_akun(user_id, jenis, detail, pada) VALUES (${id}, ${jenis}, ${detail}, ${t - lalu})`;
async function akun(nama, email, { daftar = 5, wa = null, telepon = null, tagihan = [], langganan = [] } = {}) {
  const u = await P.buatAkun({ email, nama, password: PASS });
  await sql`UPDATE users SET created_at = ${t - daftar * H}, login_terakhir = ${t - 3 * 3600}, telepon = ${telepon}, telepon_pada = ${telepon ? t : null}, percobaan_mulai = ${wa ? t - daftar * H : null} WHERE id = ${u.id}`;
  for (const x of ["dashboard", "nomor", "langganan", "periode"]) await P.tandaiTurSelesai(u.id, x).catch(() => {});
  if (wa) {
    const n = await tambahNomor("Toko", u.id);
    await sql`UPDATE numbers SET wa_id = ${wa}, last_connected_at = ${t - H} WHERE id = ${n.id}`;
  }
  for (const [status, lalu, kanal] of tagihan) {
    const o = `WA-${u.id}-${t - lalu}-abc${urut++}00`;
    const sisa = t - lalu + H;
    dunia.set(o, { status: status === "menunggu" ? "pending" : "expire", jumlah: starter.harga });
    await sql`INSERT INTO transaksi(order_id, user_id, paket_id, nama_paket, jumlah, status, kanal, bayar, kedaluwarsa, dibuat, gateway)
              VALUES (${o}, ${u.id}, ${starter.id}, ${starter.nama}, ${starter.harga}, ${status}, ${kanal}, ${sql.json({ qr: "00020101021226610014COM.GO-JEK.WWW" + o })}, ${sisa}, ${t - lalu}, 'midtrans')`;
  }
  for (const [m, s] of langganan) await sql`INSERT INTO langganan(user_id, paket_id, nama_paket, mulai, sampai, kuota_nomor, kuota_balasan, sumber) VALUES (${u.id}, ${starter.id}, ${starter.nama}, ${t + m * H}, ${t + s * H}, 1, 2000, 'midtrans')`;
  return u;
}
const baru = await akun("Agus Prasetyo", "agus.bengkel@contoh.test", { daftar: 1 });
const dikenal = await akun("Dewi Lestari", "dewi.catering@contoh.test", { wa: "6281288880001" });
const lupa = await akun("Rina Wulandari", "rina.laundry@contoh.test", { wa: "6285744443333", telepon: "6285744440000", tagihan: [["menunggu", 4 * 3600, "qris"]] });
const habis = await akun("Yusuf Maulana", "yusuf.kopi@contoh.test", { telepon: "6281311112222", tagihan: [["kedaluwarsa", 2 * H, "gopay"]] });
await akun("Lina Marlina", "lina.butik@contoh.test", { telepon: "6281322223333", tagihan: [["gagal", H, "bni"]] });
await akun("Maya Sari", "maya.skincare@contoh.test", { daftar: 33, wa: "6285611112222", langganan: [[-27, 3]] });
await jejak(baru.id, "buka_bayar", starter.nama, 5400);
await jejak(lupa.id, "wa_tersambung", "+6285744443333", 5 * H);
await jejak(lupa.id, "kuota_habis", "Free trial", 5 * 3600);
await jejak(lupa.id, "buka_bayar", starter.nama, 4 * 3600 + 120);
await jejak(lupa.id, "isi_telepon", "+6285744440000", 4 * 3600 + 5);
await jejak(habis.id, "buka_bayar", starter.nama, 2 * H + 60);
await sql`INSERT INTO sapa_bayar(order_id, user_id, tahap, dikirim) SELECT order_id, user_id, 1, ${t - 20 * 3600} FROM transaksi WHERE user_id = ${habis.id}`;
const kode = { lupa: TB.kodeBayar(lupa.id, starter.id), habis: TB.kodeBayar(habis.id, starter.id), baru: TB.kodeBayar(baru.id, starter.id) };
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
  SENDWIA_API_URL: urlSendwia,
  MIDTRANS_SERVER_KEY: "SB-Mid-server-uji",
  MIDTRANS_MODE: "sandbox",
  NODE_OPTIONS: `--import ${pathToFileURL(path.join(tmp, "tiruan.mjs")).href}`,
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

const sql2 = import(pathToFileURL(path.join(akar, "node_modules/postgres/src/index.js")).href).then((m) => m.default(pg.url, { max: 1 }));
const galatKonsol = [];
pendengar.push((m) => {
  if (m.method === "Runtime.exceptionThrown") galatKonsol.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
  if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error") galatKonsol.push(m.params.args.map((a) => a.value ?? a.description).join(" "));
});
const isiKolom = (id, v) =>
  evaluasi(`(() => { const el = document.getElementById("${id}"); Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value").set.call(el, ${JSON.stringify(v)}); el.dispatchEvent(new Event("input", { bubbles: true })); })()`);
const meluap = () => evaluasi("document.documentElement.scrollWidth - innerWidth");
const D = [1440, false, "desktop"], H_ = [390, true, "hp"];
const dua = async (nama, jalur, opsi = {}) => {
  for (const [l, hp, a] of [D, H_]) {
    await ukuran(l, hp);
    await buka(jalur);
    await foto(`${nama}-${a}`, opsi);
    const x = await meluap();
    if (x > 0) console.log(`  !! ${nama}-${a} meluap ${x}px`);
  }
};

const bayarKe = (order) => (dunia.get(order).status = "settlement");
const keluarAkun = () => cdp("Network.clearBrowserCookies");
const orderAkun = async (id) => (await (await sql2)`SELECT order_id FROM transaksi WHERE user_id = ${id} ORDER BY dibuat DESC, id DESC LIMIT 1`)[0].order_id;

/** Pengajuan template yang sebagian ditolak filter SendWia. */
async function pengajuanTemplat() {
  st.tolakTemplat = "pesanan_belum_selesai";
  await ukuran(1440, false);
  await buka("/admin/crm/resmi");
  await klikTeks("Ajukan 12 template");
  await tungguTeks("ditolak:");
  await tidur(800);
  await foto("16-sebagian-ditolak-desktop", { pilih: kartu("Template pesan") });
  await ukuran(390, true);
  await foto("16-sebagian-ditolak-hp", { pilih: kartu("Template pesan") });
  st.tolakTemplat = null;
  await ukuran(1440, false);
  await klikTeks("Ajukan 1 template");
  await tungguTeks("1 template diajukan ke Meta");
  await tidur(800);
  await foto("17-semua-diajukan-desktop", { pilih: kartu("Template pesan") });
}
/** Menu Follow-up WA yang dikirim nomor resmi. */
async function halamanFollowup() {
  const q = await sql2;
  const nama = starter.nama, harga = `Rp${starter.harga.toLocaleString("id-ID")}`;
  const buka1 = (n, topik) => `Halo ${n}, kami dari tim ChatGerCep.\n\nAnda sempat bertanya ke CS kami soal ${topik}. Pilihannya mulai dari paket ${nama} ${harga} untuk 30 hari. Balas pesan ini kalau mau dibantu pilih yang pas atau masih ada yang ingin ditanyakan.`;
  const prospek = (n, tel, minat, status, tahap, jadwal, o = {}) => q`
    INSERT INTO followup_prospek(kunci, number_id, status, tujuan, nama, minat, tahap, jadwal, siklus, dibuat, diperbarui, topik, pesan1, terkirim1, ack1, dibalas, alasan)
    VALUES (${"ss-" + tel}, ${cs.id}, ${status}, ${tel}, ${n}, ${minat}, ${tahap}, ${t + jadwal}, ${t - 90000}, ${t}, ${t - (o.lalu ?? 60)}, ${o.topik ?? null}, ${tahap ? buka1(n, o.topik) : null}, ${tahap ? t - 7200 : null}, ${o.ack ?? 0}, ${o.dibalas ? t - 1800 : null}, ${o.alasan ?? null})`;
  await prospek("Sinta", "6281355550001", 2, "dibalas", 1, 0, { topik: "paket untuk 2 nomor WhatsApp", ack: 4, dibalas: true, lalu: 10 });
  await prospek("Bagas", "6281355550002", 1, "jalan", 1, 72000, { topik: "AI untuk membalas chat bengkel motor", ack: 3, lalu: 20 });
  await prospek("Putri", "6281355550003", 1, "jalan", 0, 3000, { alasan: 'Template "Follow-up prospek 1 v1" belum disetujui Meta', lalu: 30 });
  await prospek("Anton", "6281355550004", 1, "batal", 0, 0, { alasan: "Dilewati AI: sudah bilang tidak jadi", lalu: 40 });
  await q`INSERT INTO followup(user_id, status, tahap, kunci, tujuan, nama, jadwal, dibuat, diperbarui, pesan1, terkirim1, ack1)
          VALUES (${dikenal.id}, 'terkirim', 1, 'ss-dewi', '6281288880001', 'Dewi', ${t + 2 * H}, ${t - H}, ${t}, ${"Halo Dewi, kami dari tim ChatGerCep.\n\nFree trial Anda sudah selesai karena kuota balasan AI gratisnya sudah terpakai semua, jadi AI di nomor +6281288880001 berhenti membalas chat pelanggan. Gimana hasilnya selama trial? Balas pesan ini, kami bantu pilihkan paket yang pas dengan jumlah chat usaha Anda."}, ${t - H}, 4)`;
  for (const [l, hp, a] of [D, H_]) {
    await ukuran(l, hp);
    for (const [n, jalur] of [["18-followup-akun", "/admin/followup"], ["19-followup-prospek", "/admin/followup/prospek"]]) {
      await buka(jalur);
      await evaluasi(`document.querySelectorAll("main details").forEach((d) => (d.open = true))`);
      await foto(`${n}-${a}`, { penuh: true });
      const x = await meluap();
      if (x > 0) console.log(`  !! ${n}-${a} meluap ${x}px`);
    }
  }
  await ukuran(1440, false);
  await buka("/admin/followup");
  await evaluasi(`document.querySelector("input[name=lewat][value=cs]").click()`);
  await foto("20-pilih-nomor-cs-desktop", { pilih: kartu("Pengaturan") });
}
const sambungkan = async () => {
  await masuk("admin@contoh.test");
  await ukuran(1440, false);
  await buka("/admin/crm/resmi");
  await isiKolom("api-key-sendwia", "swk_live_benar1234");
  await klikTeks("Sambungkan", "document.getElementById('api-key-sendwia').form");
  await tungguTeks("Template pesan");
};

try {
  if (process.env.HANYA_TEMPLAT) {
    await sambungkan();
    await pengajuanTemplat();
    await halamanFollowup();
  } else {
  await ukuran(1440, false);
  await masuk("dewi.catering@contoh.test");
  await dua("01-bayar-nomor-terisi", `/langganan/bayar/${starter.id}`, { penuh: true });
  await masuk("agus.bengkel@contoh.test");
  await dua("02-bayar-nomor-kosong", `/langganan/bayar/${starter.id}`, { penuh: true });
  for (const [l, hp, a] of [D, H_]) {
    await ukuran(l, hp);
    await buka(`/langganan/bayar/${starter.id}`);
    await isiKolom("telepon-bayar", "021-555");
    await klikTeks("Bayar Rp");
    await tidur(400);
    await foto(`03-nomor-salah-${a}`);
  }
  await isiKolom("telepon-bayar", "0812-9000-1111");
  await klikTeks("Bayar Rp");
  await tungguTeks("Selesaikan pembayaran");
  await foto("04-tagihan-setelah-isi-nomor-hp", { penuh: true });
  const [simpan] = await (await sql2)`SELECT telepon FROM users WHERE id = ${baru.id}`;
  if (simpan.telepon !== "6281290001111") throw new Error(`nomor tidak tersimpan: ${simpan.telepon}`);

  // Tautan bayar: tanpa login.
  await keluarAkun();
  await dua("05-tautan-lanjut-bayar", `/b/${kode.lupa}`, { penuh: true });
  await dua("06-tautan-tagihan-kedaluwarsa", `/b/${kode.habis}`, { penuh: true });
  await ukuran(390, true);
  await buka(`/b/${kode.habis}`);
  await klikTeks("Bayar Rp");
  await tungguTeks("Selesaikan pembayaran");
  await foto("07-tautan-tagihan-baru-hp", { penuh: true });
  bayarKe(await orderAkun(habis.id));
  console.log("  menunggu halaman tahu sendiri bahwa sudah lunas…");
  for (let i = 0; i < 60 && !(await evaluasi(`document.body.innerText.includes("Pembayaran berhasil")`)); i++) await tidur(1000);
  await tungguTeks("Pembayaran berhasil");
  const [aktif] = await (await sql2)`SELECT COUNT(*)::int AS n FROM langganan WHERE user_id = ${habis.id} AND sampai > ${t}`;
  if (aktif.n !== 1) throw new Error("paket tidak aktif setelah bayar lewat tautan");
  await dua("08-tautan-lunas-paket-aktif", `/b/${kode.habis}`);
  await dua("09-tautan-tidak-berlaku", "/b/a1-1-fff-abcdefghijklmnop");

  // Panel admin.
  await sambungkan();
  for (const [l, hp, a] of [D, H_]) {
    await ukuran(l, hp);
    await buka("/admin/crm/resmi");
    await foto(`10-template-${a}`, { pilih: kartu("Template pesan") });
    await evaluasi(`document.querySelectorAll("section.card details").forEach((d) => (d.open = true))`);
    await foto(`11-template-contoh-terbuka-${a}`, { pilih: kartu("Template pesan") });
    await foto(`12-sapaan-otomatis-${a}`, { pilih: kartu("Sapaan otomatis") });
    await buka("/admin/crm");
    await foto(`13-daftar-akun-${a}`, { penuh: true });
    await evaluasi(`document.querySelectorAll("main li details").forEach((d) => (d.open = true))`);
    await foto(`14-pesan-tiap-akun-${a}`, { penuh: true });
    await buka(`/admin/pengguna/${habis.id}`);
    await klikTeks("Aktivitas");
    await tidur(900);
    await foto(`15-aktivitas-akun-${a}`, { penuh: true });
    const x = await meluap();
    if (x > 0) console.log(`  !! aktivitas-${a} meluap ${x}px`);
  }
  await pengajuanTemplat();
  await halamanFollowup();
  }
  console.log("galat konsol:", galatKonsol.length ? galatKonsol : "tidak ada");
} finally {
  chrome.kill();
  server.kill();
  midtrans.close();
  await pg.berhenti().catch(() => {});
}
process.exit(0);

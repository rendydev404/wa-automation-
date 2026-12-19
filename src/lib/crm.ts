import "server-only";
import { type DataPesanCrm, type KeadaanCrm, type SumberTelepon, BATAS_PERTAMA_AWAL, BATAS_PERTAMA_MAKS, JEDA_HUBUNGI_HARI, KEADAAN_CRM, awalHariWib, pesanCrm, teleponSah, urlChatWa } from "./crm-def";
import { ULANG_KEADAAN_HARI } from "./crm-wa-def";
import { db, getSetting, sekarang, setSetting } from "./db";
import { type AturanPercobaan, aturanPercobaan, awalBulanWib } from "./langganan";
import { PenggunaError } from "./pengguna";
import { urlBayar } from "./tautan-bayar";
import { infoSesi } from "./wa";

/**
 * CRM internal: daftar pemilik akun (peran user, aktif) dengan keadaannya dan nomor WhatsApp untuk dihubungi staf.
 *
 * Keadaan dihitung di PostgreSQL dalam satu query (tanpa N+1): tiap akun memakai beberapa LATERAL lewat indeks
 * (langganan_user_sampai_idx, transaksi_user_idx, numbers_user_idx, percakapan.kunci unik, crm_hubungi_user_idx).
 * Halaman memakai kursor id (tanpa OFFSET); hitungan per tab dikelompokkan di database.
 *
 * Nomor yang dihubungi, urutan prioritas:
 *   0. nomor yang diisi pemiliknya di halaman bayar (users.telepon);
 *   1. chat CS yang ditautkan ke akun (users.cs_kunci -> percakapan.telepon): nomor pribadi yang pernah chat kita;
 *   2. nomor "teruskan ke" milik akun (nomor pribadi pemilik);
 *   3. nomor yang di-scan (nomor bisnis yang dipakai bot; AI di nomor itu bisa ikut membalas pesan staf).
 */

const HARI = 86400;
const TAGIHAN_HARI = 14;
const MAU_HABIS_HARI = 7;
/** Tagihan yang belum dibayar selama ini dianggap ditinggalkan; sebelum itu orangnya mungkin masih membayar. */
const BELUM_BAYAR_DTK = 3600;

type Sql = Awaited<ReturnType<typeof db>>;

interface BarisMentah {
  id: number;
  nama: string;
  email: string;
  created_at: number;
  login_terakhir: number | null;
  keadaan: KeadaanCrm;
  paket_nama: string | null;
  paket_sampai: number | null;
  lalu_paket: string | null;
  lalu_sampai: number | null;
  tagihan_paket: string | null;
  tagihan_pada: number | null;
  tagihan_jumlah: number | null;
  tagihan_kanal: string | null;
  tagihan_gateway: string | null;
  tagihan_status: string | null;
  tagihan_order: string | null;
  tagihan_kedaluwarsa: number | null;
  tagihan_paket_id: number | null;
  paket_id: number | null;
  lalu_paket_id: number | null;
  telepon_bayar: string | null;
  kuota_habis: boolean;
  trial_sampai: number | null;
  sesi: string[] | null;
  wa_bot: string | null;
  telepon_cs: string | null;
  pribadi: string | null;
  hubungi_pada: number | null;
  hubungi_oleh: string | null;
  /** Nomor yang dipakai urutan & kursor (mentah, sebelum teleponSah). */
  telepon: string | null;
}

export interface BarisCrm {
  id: number;
  nama: string;
  email: string;
  daftarPada: number;
  loginTerakhir: number | null;
  keadaan: KeadaanCrm;
  /** Paket yang relevan untuk keadaannya (aktif / terakhir / yang gagal dibayar). */
  paket: string | null;
  /** Paket aktif / terakhir berakhir, atau trial berakhir. */
  sampai: number | null;
  telepon: string | null;
  sumber: SumberTelepon | null;
  /** Nomor yang di-scan; terhubung = ada sesi WORKING saat ini, null = belum pernah scan. */
  nomorBot: string | null;
  terhubung: boolean | null;
  /** Tagihan yang gagal (detik epoch), hanya relevan untuk gagal_bayar. */
  tagihanPada: number | null;
  tagihan: DataPesanCrm["tagihan"];
  kuotaHabis: boolean;
  trialSampai: number | null;
  punyaNomor: boolean;
  terputus: boolean;
  /** Paket untuk tautan bayar langsung (tagihan gagal / paket yang perlu diperpanjang); null = tidak ada. */
  paketId: number | null;
  pesan: string;
  urlWa: string | null;
  hubungiPada: number | null;
  hubungiOleh: string | null;
}

/** Fragmen SELECT dasar (satu baris per akun) dengan kolom keadaan & telepon. */
function dasar(sql: Sql, kini: number, a: AturanPercobaan) {
  const trialDtk = a.ulang === "sekali" && a.hari > 0 ? a.hari * HARI : 0;
  const kuotaHabis = a.ulang === "bulanan" ? sql`u.kuota_habis_diberitahu >= ${awalBulanWib(kini)}` : sql`u.kuota_habis_diberitahu IS NOT NULL`;
  return sql`
    SELECT u.id, u.nama, u.email, u.created_at, u.login_terakhir,
           pk.nama_paket AS paket_nama, pk.sampai AS paket_sampai, lk.nama_paket AS lalu_paket, lk.sampai AS lalu_sampai,
           tg.nama_paket AS tagihan_paket, tg.dibuat AS tagihan_pada,
           tg.jumlah AS tagihan_jumlah, tg.kanal AS tagihan_kanal, tg.gateway AS tagihan_gateway, tg.status AS tagihan_status,
           tg.order_id AS tagihan_order, tg.kedaluwarsa AS tagihan_kedaluwarsa, tg.paket_id AS tagihan_paket_id, pk.paket_id, lk.paket_id AS lalu_paket_id,
           COALESCE(${kuotaHabis}, false) AS kuota_habis,
           CASE WHEN ${trialDtk}::bigint > 0 AND u.percobaan_mulai IS NOT NULL THEN u.percobaan_mulai + ${trialDtk}::bigint END AS trial_sampai,
           nm.sesi, nm.wa_bot, nm.pribadi, cs.telepon AS telepon_cs, u.telepon AS telepon_bayar,
           COALESCE(u.telepon, cs.telepon, nm.pribadi, nm.wa_bot) AS telepon,
           CASE
             WHEN tg.status IN ('gagal', 'kedaluwarsa') OR (tg.status = 'menunggu' AND tg.kedaluwarsa <= ${kini}) THEN 'gagal_bayar'
             WHEN tg.status = 'menunggu' AND tg.dibuat <= ${kini - BELUM_BAYAR_DTK} THEN 'belum_bayar'
             WHEN pk.sampai IS NOT NULL AND pk.sampai <= ${kini + MAU_HABIS_HARI * HARI} THEN 'mau_habis'
             WHEN pk.sampai IS NOT NULL THEN 'berlangganan'
             WHEN lk.sampai IS NOT NULL THEN 'paket_habis'
             WHEN nm.wa_bot IS NULL THEN 'belum_scan'
             WHEN ${kuotaHabis} OR (${trialDtk}::bigint > 0 AND u.percobaan_mulai + ${trialDtk}::bigint <= ${kini}) THEN 'trial_habis'
             ELSE 'trial'
           END AS keadaan
      FROM users u
      LEFT JOIN LATERAL (
        SELECT l.nama_paket, l.sampai, l.paket_id FROM langganan l
         WHERE l.user_id = u.id AND l.sampai > ${kini}
         ORDER BY l.sampai DESC, l.id DESC LIMIT 1
      ) pk ON true
      LEFT JOIN LATERAL (
        SELECT l.nama_paket, l.sampai, l.paket_id FROM langganan l
         WHERE l.user_id = u.id AND l.sampai <= ${kini}
         ORDER BY l.sampai DESC, l.id DESC LIMIT 1
      ) lk ON true
      LEFT JOIN LATERAL (
        SELECT t.nama_paket, t.dibuat, t.status, t.jumlah, t.kanal, t.gateway, t.order_id, t.kedaluwarsa, t.paket_id FROM transaksi t
         WHERE t.user_id = u.id AND t.dibuat >= ${kini - TAGIHAN_HARI * HARI} AND (t.status <> 'menunggu' OR t.kanal IS NOT NULL)
           AND t.order_id LIKE 'WA-%' AND t.paket_id IS NOT NULL AND t.api_aplikasi_id IS NULL
         ORDER BY t.dibuat DESC, t.id DESC LIMIT 1
      ) tg ON true
      LEFT JOIN LATERAL (
        SELECT array_agg(n.sesi ORDER BY n.id) AS sesi,
               (array_agg(n.wa_id ORDER BY n.last_connected_at DESC NULLS LAST, n.id) FILTER (WHERE n.wa_id IS NOT NULL))[1] AS wa_bot,
               (array_agg(n.teruskan_ke ORDER BY n.id) FILTER (WHERE n.teruskan_ke IS NOT NULL))[1] AS pribadi
          FROM numbers n WHERE n.user_id = u.id
      ) nm ON true
      LEFT JOIN percakapan cs ON cs.kunci = u.cs_kunci
     WHERE u.peran = 'user' AND u.status = 'aktif'`;
}

const polaCari = (mentah?: string) => {
  const cari = mentah?.trim().toLowerCase().slice(0, 100) ?? "";
  const digit = cari.replace(/\D/g, "");
  // "0812…" dicari sebagai "62812…" (telepon tersimpan dalam format internasional).
  const tel = digit.length >= 4 ? (digit.startsWith("0") ? `62${digit.slice(1)}` : digit) : "";
  const esc = (s: string) => `%${s.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  return { cari, pola: esc(cari), polaTel: tel ? esc(tel) : "" };
};

/**
 * Kursor halaman: "<punya nomor 1|0>.<id>". Urutan = akun yang punya nomor WhatsApp dulu (bisa langsung dihubungi),
 * lalu yang belum; di dalamnya terbaru dulu. null = halaman pertama.
 */
export function uraiKursorCrm(v: unknown): { punya: number; id: number } | null {
  const m = typeof v === "string" ? /^([01])\.(\d{1,10})$/.exec(v) : null;
  return m ? { punya: Number(m[1]), id: Number(m[2]) } : null;
}

export async function daftarCrm(opsi: { keadaan?: KeadaanCrm | ""; cari?: string; kursor?: string; batas?: number }) {
  const [sql, aturan] = await Promise.all([db(), aturanPercobaan()]);
  const kini = sekarang();
  const batas = Math.min(Math.max(opsi.batas ?? 25, 1), 100);
  const k = opsi.keadaan ?? "";
  const { cari, pola, polaTel } = polaCari(opsi.cari);
  const kur = uraiKursorCrm(opsi.kursor);
  const baris = await sql<BarisMentah[]>`
    SELECT x.*, h.pada AS hubungi_pada, h.oleh AS hubungi_oleh
      FROM (${dasar(sql, kini, aturan)}) x
      LEFT JOIN LATERAL (
        SELECT c.pada, a.nama AS oleh FROM crm_hubungi c LEFT JOIN users a ON a.id = c.admin_id
         WHERE c.user_id = x.id ORDER BY c.pada DESC, c.id DESC LIMIT 1
      ) h ON true
     WHERE (${k} = '' OR x.keadaan = ${k})
       AND (${kur?.punya ?? null}::integer IS NULL OR ((x.telepon IS NOT NULL)::int, x.id) < (${kur?.punya ?? null}::integer, ${kur?.id ?? null}::integer))
       AND (${cari} = '' OR x.email LIKE ${pola} OR lower(x.nama) LIKE ${pola} OR (${polaTel} <> '' AND x.telepon LIKE ${polaTel}))
     ORDER BY (x.telepon IS NOT NULL) DESC, x.id DESC
     LIMIT ${batas + 1}`;
  const halaman = baris.slice(0, batas);
  const akhir = halaman.at(-1);
  return {
    daftar: halaman.map((b) => olah(b, kini)),
    berikut: baris.length > batas && akhir ? `${akhir.telepon === null ? 0 : 1}.${akhir.id}` : null,
  };
}

/** Satu akun (keadaan & nomornya dihitung ulang dari database): dasar kirim lewat WhatsApp resmi. null = bukan pengguna aktif. */
export async function satuCrm(id: number): Promise<BarisCrm | null> {
  const [sql, aturan] = await Promise.all([db(), aturanPercobaan()]);
  const kini = sekarang();
  const [b] = await sql<BarisMentah[]>`
    SELECT x.*, h.pada AS hubungi_pada, h.oleh AS hubungi_oleh
      FROM (${dasar(sql, kini, aturan)} AND u.id = ${id}) x
      LEFT JOIN LATERAL (
        SELECT c.pada, a.nama AS oleh FROM crm_hubungi c LEFT JOIN users a ON a.id = c.admin_id
         WHERE c.user_id = x.id ORDER BY c.pada DESC, c.id DESC LIMIT 1
      ) h ON true`;
  return b ? olah(b, kini) : null;
}

/**
 * Akun yang layak disapa otomatis lewat WhatsApp resmi (crm-wa-otomatis.ts): punya nomor, belum dihubungi siapa pun dalam
 * JEDA_HUBUNGI_HARI, belum pernah disapa untuk keadaan yang sama dalam ULANG_KEADAAN_HARI, tidak sedang chat dengan CS atau
 * baru di-follow-up GercepBot, tidak pernah menolak dihubungi, dan bukan akun pemilik nomor CS itu sendiri.
 */
function calon(sql: Sql, kini: number, a: AturanPercobaan, keadaan: readonly KeadaanCrm[]) {
  const sejak = kini - JEDA_HUBUNGI_HARI * HARI;
  return sql`
    (${dasar(sql, kini, a)}) x
      JOIN users ux ON ux.id = x.id
     WHERE x.telepon IS NOT NULL AND x.keadaan = ANY(${sql.array([...keadaan])})
       AND NOT EXISTS (SELECT 1 FROM crm_hubungi c WHERE c.user_id = x.id
                        AND (c.pada > ${sejak} OR (c.keadaan = x.keadaan AND c.pada > ${kini - ULANG_KEADAAN_HARI * HARI})))
       AND NOT EXISTS (SELECT 1 FROM followup f WHERE f.user_id = x.id AND (f.status = 'stop' OR GREATEST(f.terkirim1, f.terkirim2, f.dibalas) > ${sejak}))
       AND NOT EXISTS (SELECT 1 FROM percakapan p WHERE p.kunci = ux.cs_kunci AND p.terakhir_pada > ${sejak})
       AND x.id NOT IN (SELECT c.user_id FROM numbers r JOIN numbers c ON c.id = r.otak_dari WHERE r.otak_dari IS NOT NULL AND c.user_id IS NOT NULL)
       AND NOT EXISTS (SELECT 1 FROM crm_wa_chat w WHERE w.user_id = x.id AND (w.berhenti OR w.stop_pada IS NOT NULL OR w.terakhir_pada > ${sejak}))`;
}

/** Calon berikutnya: yang paling mendesak dulu (urutan KEADAAN_CRM), lalu akun terbaru. `lewati` = id yang sedang ditahan. */
export async function calonOtomatis(keadaan: readonly KeadaanCrm[], lewati: number[] = [], batas = 1): Promise<{ id: number; keadaan: KeadaanCrm }[]> {
  if (!keadaan.length) return [];
  const [sql, aturan] = await Promise.all([db(), aturanPercobaan()]);
  const b = await sql<{ id: number; keadaan: KeadaanCrm }[]>`
    SELECT x.id, x.keadaan FROM ${calon(sql, sekarang(), aturan, keadaan)} AND x.id <> ALL(${lewati}::int[])
     ORDER BY array_position(${sql.array([...KEADAAN_CRM])}, x.keadaan), x.id DESC LIMIT ${batas}`;
  return [...b];
}

/** Berapa akun yang menunggu disapa, per keadaan (semua keadaan, supaya staf melihat angkanya sebelum mencentang). */
export async function hitungCalon(): Promise<Partial<Record<KeadaanCrm, number>>> {
  const [sql, aturan] = await Promise.all([db(), aturanPercobaan()]);
  const b = await sql<{ keadaan: KeadaanCrm; n: number }[]>`
    SELECT x.keadaan, COUNT(*)::int AS n FROM ${calon(sql, sekarang(), aturan, KEADAAN_CRM)} GROUP BY x.keadaan`;
  return Object.fromEntries(b.map((x) => [x.keadaan, x.n]));
}

/** Jumlah akun per keadaan (mengikuti pencarian), satu pemindaian dikelompokkan di database. */
export async function hitungCrm(opsi: { cari?: string } = {}): Promise<Record<KeadaanCrm | "semua", number>> {
  const [sql, aturan] = await Promise.all([db(), aturanPercobaan()]);
  const { cari, pola, polaTel } = polaCari(opsi.cari);
  const baris = await sql<{ keadaan: KeadaanCrm; n: number }[]>`
    SELECT x.keadaan, COUNT(*)::int AS n
      FROM (${dasar(sql, sekarang(), aturan)}) x
     WHERE (${cari} = '' OR x.email LIKE ${pola} OR lower(x.nama) LIKE ${pola} OR (${polaTel} <> '' AND x.telepon LIKE ${polaTel}))
     GROUP BY x.keadaan`;
  const hasil = Object.fromEntries([["semua", 0], ...KEADAAN_CRM.map((k) => [k, 0])]) as Record<KeadaanCrm | "semua", number>;
  for (const b of baris) {
    hasil[b.keadaan] = b.n;
    hasil.semua += b.n;
  }
  return hasil;
}

function olah(b: BarisMentah, kini: number): BarisCrm {
  const cs = teleponSah(b.telepon_cs);
  const pribadi = teleponSah(b.pribadi);
  const bot = teleponSah(b.wa_bot);
  const bayar = teleponSah(b.telepon_bayar);
  const telepon = bayar ?? cs ?? pribadi ?? bot;
  const sumber: SumberTelepon | null = bayar && bayar !== cs ? "bayar" : cs ? "chat_cs" : pribadi ? "pribadi" : bot ? "bot" : null;
  const paket =
    b.keadaan === "gagal_bayar" || b.keadaan === "belum_bayar" ? b.tagihan_paket : b.keadaan === "paket_habis" ? b.lalu_paket : (b.paket_nama ?? null);
  const sampai =
    b.keadaan === "mau_habis" || b.keadaan === "berlangganan" ? b.paket_sampai : b.keadaan === "paket_habis" ? b.lalu_sampai : b.keadaan === "trial" ? b.trial_sampai : null;
  const status = (b.sesi ?? []).map((s) => infoSesi(s).status);
  const data = {
    keadaan: b.keadaan,
    nama: b.nama,
    paket,
    sampai,
    tagihanPada: b.tagihan_pada,
    daftarPada: b.created_at,
    nomorBot: bot,
    tagihan: b.tagihan_status
      ? {
          orderId: b.tagihan_order ?? "",
          jumlah: b.tagihan_jumlah ?? 0,
          kanal: b.tagihan_kanal,
          gateway: b.tagihan_gateway,
          // Webhook "expire" bisa terlambat: yang lewat batas sudah tidak bisa dibayar.
          status: b.tagihan_status === "menunggu" && (b.tagihan_kedaluwarsa ?? kini + 1) <= kini ? "kedaluwarsa" : b.tagihan_status,
          kedaluwarsa: b.tagihan_kedaluwarsa,
        }
      : null,
    kuotaHabis: b.kuota_habis,
    trialSampai: b.trial_sampai,
    punyaNomor: status.length > 0,
    terputus: !!bot && status.every((s) => s !== "WORKING" && s !== "STARTING"),
  } satisfies DataPesanCrm;
  const paketId = { belum_bayar: b.tagihan_paket_id, gagal_bayar: b.tagihan_paket_id, mau_habis: b.paket_id, paket_habis: b.lalu_paket_id, trial_habis: null, belum_scan: null, trial: null, berlangganan: null }[b.keadaan];
  // Pembayaran yang belum selesai: tautan langsung ke tagihannya, tanpa login.
  const langsung = paketId && (b.keadaan === "belum_bayar" || b.keadaan === "gagal_bayar") ? `\n\nBayar langsung di sini: ${urlBayar(b.id, paketId)}` : "";
  const pesan = pesanCrm(data, kini) + langsung;
  return {
    ...data,
    id: b.id,
    email: b.email,
    loginTerakhir: b.login_terakhir,
    telepon,
    sumber,
    paketId,
    terhubung: bot ? status.includes("WORKING") : null,
    pesan,
    urlWa: telepon ? urlChatWa(telepon, pesan) : null,
    hubungiPada: b.hubungi_pada,
    hubungiOleh: b.hubungi_oleh,
  };
}

/**
 * Catat staf membuka chat WhatsApp ke akun ini (tombol Chat). pertama dihitung ulang di server (chat CS tertaut dengan
 * nomor = bukan chat pertama), tidak dipercaya dari klien. Akun yang bukan pengguna biasa diabaikan.
 */
export async function catatHubungi(adminId: number, userId: number, keadaan: KeadaanCrm): Promise<boolean> {
  const sql = await db();
  const r = await sql`
    INSERT INTO crm_hubungi(user_id, admin_id, keadaan, pertama, pada)
    SELECT u.id, ${adminId}, ${keadaan},
           NOT EXISTS (SELECT 1 FROM percakapan p WHERE p.kunci = u.cs_kunci AND p.telepon IS NOT NULL AND p.telepon = COALESCE(u.telepon, p.telepon)),
           ${sekarang()}
      FROM users u WHERE u.id = ${userId} AND u.peran = 'user'`;
  return r.count > 0;
}

/** Batas chat pertama per staf per hari (setelan admin). */
export async function batasPertama(): Promise<number> {
  const mentah = await getSetting("crm_batas_pertama");
  const n = mentah === null || mentah.trim() === "" ? NaN : Number(mentah);
  return Number.isInteger(n) && n >= 0 ? Math.min(n, BATAS_PERTAMA_MAKS) : BATAS_PERTAMA_AWAL;
}

export async function simpanBatasPertama(n: number): Promise<void> {
  if (!Number.isInteger(n) || n < 0 || n > BATAS_PERTAMA_MAKS) throw new PenggunaError(`Batas harus angka 0–${BATAS_PERTAMA_MAKS}.`);
  await setSetting("crm_batas_pertama", String(n));
}

/** Jumlah akun berbeda yang dibuka chat pertamanya oleh staf ini sejak awal hari WIB (indeks parsial crm_hubungi_pertama_idx). */
export async function pertamaHariIni(adminId: number): Promise<number> {
  const sql = await db();
  const [r] = await sql<{ n: number }[]>`
    SELECT COUNT(DISTINCT user_id)::int AS n FROM crm_hubungi
     WHERE admin_id = ${adminId} AND pertama AND pada >= ${awalHariWib(sekarang())}`;
  return r.n;
}

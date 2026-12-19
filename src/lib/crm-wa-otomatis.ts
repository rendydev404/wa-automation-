import "server-only";
import { calonOtomatis, hitungCalon, satuCrm } from "./crm";
import { type KeadaanCrm, awalHariWib } from "./crm-def";
import { kirimTemplat, pratinjauTemplat, resmiTersambung, segarkanTemplatMenunggu } from "./crm-wa";
import { type SapaanAkun, type SetelanOtomatis, type StatusPesanCrm, uraiOtomatis } from "./crm-wa-def";
import { db, getSetting, sekarang, setSetting } from "./db";
import { kirimNotifAdmin } from "./notifikasi";
import { PenggunaError } from "./pengguna";

/**
 * Penyapa otomatis CRM: tiap menit, paling banyak satu akun yang belum di-follow-up dikirimi template WhatsApp resmi sesuai
 * keadaannya (crm-wa-def.ts). Balasannya dijawab AI (crm-wa.ts -> bridge.ts).
 *
 * Pengaman:
 *   - Bawaan MATI; jam kerja WIB, batas pesan & anggaran rupiah per hari, jarak acak antar pesan.
 *   - Satu akun: satu sapaan per keadaan per 30 hari, jeda 3 hari dari kontak mana pun (calonOtomatis di crm.ts).
 *   - Rem otomatis: banyak pesan gagal atau banyak penerima menolak dalam 24 jam = mati sendiri + notifikasi admin, karena
 *     kualitas nomor di Meta turun bila diteruskan. Menyalakan lagi = keputusan admin.
 *   - Saldo habis / SendWia tidak menjawab: berhenti sejam lalu mencoba lagi.
 * Hemat: putaran tanpa giliran hanya membaca memori; query calon baru berjalan bila semua syarat waktu & batas terpenuhi.
 */
const KUNCI = "crm_wa_otomatis";
const KUNCI_REM = "crm_wa_otomatis_rem";
const KUNCI_LEPAS_REM = "crm_wa_otomatis_rem_lepas";
const PUTARAN_MS = 60_000;
const JAM_MS = 3600_000;
const JARAK_MS: readonly [number, number] = [60_000, 180_000];
/** Rem: dinilai setelah sekian template dalam 24 jam. */
const REM_MIN = 10;
const REM_GAGAL = 0.3;
const REM_TOLAK = 0.15;

interface Memori {
  timer: ReturnType<typeof setInterval> | null;
  jalan: boolean;
  bolehPada: number;
  /** Jarak antar template, bersama sapaan CRM dan follow-up (giliranResmi). */
  kirimPada: number;
  tahanFollowup: string | null;
  /** Alasan penahanan terakhir, tampil di halaman WhatsApp resmi. */
  tahan: string | null;
  /** Akun yang pratinjaunya ditolak: dilewati sampai waktu ini (ms). */
  lewati: Map<number, number>;
  /** Keadaan yang templatenya belum siap: dilewati sampai waktu ini (ms). */
  keadaan: Map<KeadaanCrm, number>;
}
const g = globalThis as unknown as { __crmWaOtomatis?: Memori };
const m: Memori = (g.__crmWaOtomatis ??= { timer: null, jalan: false, bolehPada: 0, kirimPada: 0, tahan: null, tahanFollowup: null, lewati: new Map(), keadaan: new Map() });

export async function setelanOtomatis(): Promise<SetelanOtomatis> {
  try {
    const d = JSON.parse((await getSetting(KUNCI)) || "{}");
    const s = uraiOtomatis(d);
    // Setelan yang disimpan sebelum ada keadaan "Belum dibayar": ikut disapa bila gagal bayar juga disapa.
    if (d.keadaan && !d.v && s.keadaan.includes("gagal_bayar")) s.keadaan = ["belum_bayar", ...s.keadaan];
    return s;
  } catch {
    return uraiOtomatis(null);
  }
}

export async function simpanOtomatis(s: SetelanOtomatis): Promise<SetelanOtomatis> {
  const baru = uraiOtomatis(s);
  if (baru.aktif && !baru.keadaan.length) throw new PenggunaError("Pilih minimal satu keadaan akun.");
  if (baru.aktif && !(await resmiTersambung())) throw new PenggunaError("Sambungkan nomor WhatsApp resmi dulu.");
  await setSetting(KUNCI, JSON.stringify({ ...baru, v: 2 }));
  if (baru.aktif) await lepasRemResmi();
  m.bolehPada = 0;
  m.kirimPada = 0;
  m.tahan = null;
  m.lewati.clear();
  m.keadaan.clear();
  return baru;
}

interface Hari {
  terkirim: number;
  biaya: number;
  dibalas: number;
}
async function hariIni(): Promise<Hari> {
  const sql = await db();
  const awal = awalHariWib(sekarang());
  const [r] = await sql<Hari[]>`
    SELECT COUNT(*) FILTER (WHERE p.jenis = 'template' AND p.status <> 'gagal')::int AS terkirim,
           COALESCE(SUM(p.biaya), 0)::int AS biaya,
           COUNT(DISTINCT p.chat_id) FILTER (WHERE p.jenis = 'template' AND c.masuk_pada >= p.pada)::int AS dibalas
      FROM crm_wa_pesan p JOIN crm_wa_chat c ON c.id = p.chat_id
     WHERE NOT p.masuk AND p.pada >= ${awal}`;
  return r;
}

/** Hanya pesan yang diterima WhatsApp (punya id): saldo habis atau nomor terputus bukan tanda kualitas nomor turun. */
async function periksaRem(): Promise<string | null> {
  const sql = await db();
  const lepas = Number((await getSetting(KUNCI_LEPAS_REM)) || 0);
  const [r] = await sql<{ n: number; gagal: number; tolak: number }[]>`
    SELECT COUNT(*)::int AS n, COUNT(*) FILTER (WHERE p.status = 'gagal')::int AS gagal,
           COUNT(DISTINCT p.chat_id) FILTER (WHERE c.stop_pada >= p.pada)::int AS tolak
      FROM crm_wa_pesan p JOIN crm_wa_chat c ON c.id = p.chat_id
     WHERE NOT p.masuk AND p.jenis = 'template' AND p.wa_id IS NOT NULL AND p.pada > ${Math.max(sekarang() - 86400, lepas)}`;
  if (r.n < REM_MIN) return null;
  if (r.gagal / r.n >= REM_GAGAL) return `${r.gagal} dari ${r.n} pesan gagal dalam 24 jam`;
  if (r.tolak / r.n >= REM_TOLAK) return `${r.tolak} dari ${r.n} penerima menolak dihubungi dalam 24 jam`;
  return null;
}

async function pasangRem(s: SetelanOtomatis, rem: string): Promise<void> {
  await setSetting(KUNCI, JSON.stringify({ ...s, aktif: false, v: 2 }));
  await setSetting(KUNCI_REM, JSON.stringify({ pada: sekarang(), alasan: rem }));
  await kirimNotifAdmin({
    jenis: "admin_crm",
    judul: { id: "Sapaan & follow-up dari nomor resmi dihentikan", en: "Official-number messages stopped" },
    isi: { id: `${rem}. Cek isi template dan daftar akunnya sebelum menyalakan lagi.`, en: `${rem}. Review before turning it back on.` },
    tautan: "/admin/crm/resmi",
  });
}

export async function remResmi(): Promise<{ pada: number; alasan: string } | null> {
  const r = await getSetting(KUNCI_REM);
  return r ? (JSON.parse(r) as { pada: number; alasan: string }) : null;
}
/** Kiriman sebelum rem dilepas tidak dihitung lagi, supaya rem tidak langsung menyala ulang. */
export async function lepasRemResmi(): Promise<void> {
  if (!(await getSetting(KUNCI_REM))) return;
  await setSetting(KUNCI_REM, "");
  await setSetting(KUNCI_LEPAS_REM, String(sekarang()));
}

/**
 * Satu giliran kirim untuk follow-up (followup.ts) dari nomor resmi. Batas & anggaran per hari, jarak antar pesan, dan rem
 * dihitung bersama sapaan CRM karena nomornya sama. `kirim` menerima sisa anggaran dan mengembalikan true bila satu
 * template terkirim. Jam kirim diperiksa pemanggil (setelannya sendiri).
 */
export async function giliranResmi(kirim: (sisaAnggaran: number) => Promise<boolean>): Promise<boolean> {
  if (m.jalan || Date.now() < m.kirimPada) return false;
  m.jalan = true;
  try {
    m.tahanFollowup = null;
    if (!(await resmiTersambung())) return ((m.tahanFollowup = "WhatsApp resmi belum disambungkan"), false);
    if (await remResmi()) return false;
    const [s, h, rem] = await Promise.all([setelanOtomatis(), hariIni(), periksaRem()]);
    if (rem) return (await pasangRem(s, rem), false);
    if (h.terkirim >= s.batasHari) return ((m.tahanFollowup = `Batas ${s.batasHari} pesan nomor resmi hari ini tercapai`), false);
    if (h.biaya >= s.anggaranHari) return ((m.tahanFollowup = "Anggaran nomor resmi hari ini tercapai"), false);
    if (!(await kirim(s.anggaranHari - h.biaya))) return false;
    m.kirimPada = Date.now() + jarak();
    return true;
  } finally {
    m.jalan = false;
  }
}
export const tahanFollowupResmi = (): string | null => m.tahanFollowup;

const jarak = (): number => JARAK_MS[0] + Math.random() * (JARAK_MS[1] - JARAK_MS[0]);

/** Masalah di nomor / akun SendWia kita (bukan di penerimanya): semua sapaan menunggu, akun calon tidak dilewati. */
const galatUmum = (kode: string | null | undefined): boolean => !!kode && (/^(device|account|rate|official|spend|http_5)/.test(kode) || ["jaringan", "unauthorized", "harga"].includes(kode));

const jamWib = (): number => new Date(Date.now() + 7 * JAM_MS).getUTCHours();
const tahan = (alasan: string | null, ms = 0): false => {
  m.tahan = alasan;
  if (ms) m.bolehPada = Date.now() + ms;
  return false;
};

/** Satu putaran. true = satu template terkirim. Diekspor untuk uji (jam WIB bisa ditentukan). */
export async function putaranOtomatis(jam = jamWib()): Promise<boolean> {
  if (m.jalan || Date.now() < Math.max(m.bolehPada, m.kirimPada)) return false;
  m.jalan = true;
  let calon: number | null = null;
  try {
    const s = await setelanOtomatis();
    if (!s.aktif) return tahan(null);
    if (!(await resmiTersambung())) return tahan("WhatsApp resmi tidak tersambung");
    if (jam < s.jamMulai || jam >= s.jamAkhir) return tahan(`Di luar jam kirim (${s.jamMulai}.00–${s.jamAkhir}.00 WIB)`);
    const [h, rem] = await Promise.all([hariIni(), periksaRem()]);
    if (rem) {
      await pasangRem(s, rem);
      return tahan(null);
    }
    if (h.terkirim >= s.batasHari) return tahan(`Batas ${s.batasHari} pesan hari ini tercapai`);
    if (h.biaya >= s.anggaranHari) return tahan("Anggaran hari ini tercapai");

    const t = Date.now();
    for (const [id, sampai] of m.lewati) if (sampai < t) m.lewati.delete(id);
    const boleh = s.keadaan.filter((k) => (m.keadaan.get(k) ?? 0) < t);
    if (!boleh.length) return tahan("Menunggu template disetujui Meta");
    const [c] = await calonOtomatis(boleh, [...m.lewati.keys()]);
    // Tidak ada calon: query calon tidak perlu diulang tiap menit.
    if (!c) return tahan(null, 5 * 60_000);

    calon = c.id;
    // Tagihan yang masih menunggu ditanyakan dulu ke providernya: orang yang baru saja membayar tidak ditagih.
    if (c.keadaan === "belum_bayar" || c.keadaan === "gagal_bayar") {
      const { tagihan } = (await satuCrm(c.id)) ?? {};
      if (tagihan?.orderId && !["gagal", "kedaluwarsa"].includes(tagihan.status)) {
        const { terapkanStatus } = await import("./langganan");
        const st = await terapkanStatus(tagihan.orderId).catch(() => null);
        if (!st) {
          m.lewati.set(c.id, t + JAM_MS / 2);
          return tahan("Status tagihan belum bisa dipastikan ke provider pembayaran");
        }
        if (st.status !== "menunggu") return tahan(null);
      }
    }
    const p = await pratinjauTemplat(c.id);
    // Keadaannya berubah di antara dua query (mis. baru saja bayar).
    if (!boleh.includes(p.keadaan)) return tahan(null);
    if (!p.boleh || p.harga === null) {
      if (p.kode?.startsWith("template_")) m.keadaan.set(p.keadaan, t + JAM_MS);
      else if (p.kode === "insufficient_balance") return await saldoHabis();
      else if (galatUmum(p.kode)) return tahan(p.alasan, JAM_MS / 4);
      else m.lewati.set(c.id, t + 24 * JAM_MS);
      return tahan(p.alasan);
    }
    if (h.biaya + p.harga > s.anggaranHari) return tahan("Anggaran hari ini tercapai");
    await kirimTemplat(null, c.id, p.harga, crypto.randomUUID(), p.isi);
    m.kirimPada = Date.now() + jarak();
    return (tahan(null), true);
  } catch (e) {
    const kode = (e as { kode?: string }).kode;
    const pesan = e instanceof PenggunaError ? e.message : "Gagal mengirim";
    if (!(e instanceof PenggunaError)) console.error("[crm-wa-otomatis]", e instanceof Error ? e.message : e);
    if (kode === "insufficient_balance" || pesan.startsWith("Saldo")) return await saldoHabis();
    if (galatUmum(kode)) return tahan(pesan, JAM_MS / 4);
    // Ditolak karena penerimanya: lewati akun ini sehari supaya antrean di belakangnya tetap jalan.
    if (calon !== null) m.lewati.set(calon, Date.now() + 24 * JAM_MS);
    return tahan(pesan, 2 * 60_000);
  } finally {
    m.jalan = false;
  }
}

async function saldoHabis(): Promise<false> {
  await kirimNotifAdmin({
    jenis: "admin_crm",
    judul: { id: "Saldo SendWia habis", en: "SendWia balance is empty" },
    isi: { id: "Sapaan otomatis CRM berhenti sampai saldo diisi. Balasan AI di nomor resmi juga bisa gagal.", en: "CRM auto-greeting is paused until you top up." },
    tautan: "/admin/crm/resmi",
    kunci: `crm-wa-saldo-${awalHariWib(sekarang())}`,
  });
  return tahan("Saldo SendWia habis", JAM_MS);
}

export interface StatusOtomatis {
  setelan: SetelanOtomatis;
  hari: Hari;
  menunggu: Partial<Record<KeadaanCrm, number>>;
  rem: { pada: number; alasan: string } | null;
  tahan: string | null;
}
export async function statusOtomatis(): Promise<StatusOtomatis> {
  const [setelan, hari, menunggu, rem] = await Promise.all([setelanOtomatis(), hariIni(), hitungCalon(), remResmi()]);
  return { setelan, hari, menunggu, rem, tahan: setelan.aktif ? m.tahan : null };
}

/** Sapaan terakhir untuk akun-akun di satu halaman Daftar akun (satu query, tanpa N+1). */
export async function sapaanAkun(ids: number[]): Promise<Map<number, SapaanAkun>> {
  if (!ids.length) return new Map();
  const sql = await db();
  const b = await sql<(SapaanAkun & { userId: number })[]>`
    SELECT DISTINCT ON (c.user_id) c.user_id AS "userId", c.id AS "chatId", p.status, p.pada, COALESCE(c.masuk_pada >= p.pada, false) AS dibalas,
           c.berhenti OR c.stop_pada IS NOT NULL AS "janganSapa"
      FROM crm_wa_chat c
      LEFT JOIN LATERAL (SELECT status, pada FROM crm_wa_pesan WHERE chat_id = c.id AND jenis = 'template' ORDER BY id DESC LIMIT 1) p ON true
     WHERE c.user_id = ANY(${ids})
     ORDER BY c.user_id, c.terakhir_pada DESC`;
  return new Map(b.map((x) => [x.userId, { ...x, status: x.status as StatusPesanCrm | null }]));
}

/** Status template berubah di Meta: keadaan yang tadinya ditahan karena templatenya belum siap boleh dicoba lagi. */
export async function cekTemplat(): Promise<void> {
  try {
    if (await segarkanTemplatMenunggu()) m.keadaan.clear();
  } catch (e) {
    console.error("[crm-wa-otomatis] cek template:", e instanceof Error ? e.message : e);
  }
}

export function mulaiOtomatis(): void {
  if (m.timer) return;
  m.timer = setInterval(() => {
    void cekTemplat();
    void putaranOtomatis();
  }, PUTARAN_MS);
  m.timer.unref?.();
}

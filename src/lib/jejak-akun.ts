import "server-only";
import { db, sekarang } from "./db";

/**
 * Jejak aktivitas penting tiap akun, sebagai bahan follow-up CRM. Tabel jejak_akun hanya menyimpan kejadian yang belum
 * tercatat di tabel lain; tagihan, sapaan, balasan, dan email dibaca langsung dari tabelnya (garisWaktu), jadi riwayat
 * sebelum fitur ini ada pun ikut tampil dan tidak ada data dobel.
 */
export const JEJAK = {
  masuk: "Masuk ke dasbor",
  buka_bayar: "Membuka halaman bayar",
  buka_tautan: "Membuka tautan bayar dari follow-up",
  isi_telepon: "Mengisi nomor WhatsApp",
  tagihan_ditolak: "Metode bayar ditolak provider",
  tagihan_gagal: "Pembayaran gagal",
  tagihan_dibatalkan: "Membatalkan tagihan",
  wa_tersambung: "Menyambungkan WhatsApp",
  wa_terputus: "WhatsApp dikeluarkan dari HP",
  kuota_habis: "Kuota balasan AI habis",
} as const;
export type JenisJejak = keyof typeof JEJAK;

const RETENSI_HARI = 365;

/**
 * Dicatat di latar dan tidak pernah melempar: pemanggilnya (bayar, login, jembatan) tidak boleh gagal atau menunggu.
 * jeda = kejadian yang sama dalam sekian detik tidak dicatat ulang. Akun staf tidak dicatat.
 */
export function catatJejak(userId: number, jenis: JenisJejak, detail?: string | null, jeda = 0): Promise<void> {
  const kini = sekarang();
  return db()
    .then(async (sql) => {
      await sql`
        INSERT INTO jejak_akun(user_id, jenis, detail, pada)
        SELECT u.id, ${jenis}, ${detail?.slice(0, 200) ?? null}, ${kini} FROM users u
         WHERE u.id = ${userId} AND u.peran = 'user'
           AND NOT EXISTS (SELECT 1 FROM jejak_akun j WHERE j.user_id = u.id AND j.pada > ${kini - jeda} AND j.jenis = ${jenis} AND j.detail IS NOT DISTINCT FROM ${detail?.slice(0, 200) ?? null})`;
    })
    .catch((e) => console.warn("[jejak] gagal mencatat:", e instanceof Error ? e.message : e));
}

export interface Kejadian {
  jenis: string;
  detail: string | null;
  pada: number;
}

/** Kejadian terbaru satu akun dari semua sumber. Tiap cabang dibatasi dan lewat indeks per akun. */
export async function garisWaktu(userId: number, batas = 40): Promise<Kejadian[]> {
  const sql = await db();
  const b = await sql<Kejadian[]>`
    SELECT jenis, detail, pada FROM (
      (SELECT jenis, detail, pada FROM jejak_akun WHERE user_id = ${userId} ORDER BY pada DESC, id DESC LIMIT ${batas})
      UNION ALL
      (SELECT 'daftar', NULL, created_at FROM users WHERE id = ${userId})
      UNION ALL
      (SELECT 'tagihan_dibuat', nama_paket || '|' || jumlah || '|' || COALESCE(kanal, ''), dibuat FROM transaksi WHERE user_id = ${userId} ORDER BY dibuat DESC, id DESC LIMIT ${batas})
      UNION ALL
      (SELECT CASE WHEN status = 'kedaluwarsa' THEN 'tagihan_kedaluwarsa' ELSE 'tagihan_lunas' END, nama_paket || '|' || jumlah || '|' || COALESCE(kanal, ''),
              CASE WHEN status = 'kedaluwarsa' THEN COALESCE(kedaluwarsa, dibuat) ELSE dibayar END
         FROM transaksi WHERE user_id = ${userId} AND (status = 'kedaluwarsa' OR dibayar IS NOT NULL) ORDER BY dibuat DESC, id DESC LIMIT ${batas})
      UNION ALL
      (SELECT 'email_tagihan', NULL, dikirim FROM sapa_bayar WHERE user_id = ${userId} ORDER BY dikirim DESC LIMIT ${batas})
      UNION ALL
      (SELECT 'chat_staf', a.nama, h.pada FROM crm_hubungi h JOIN users a ON a.id = h.admin_id WHERE h.user_id = ${userId} ORDER BY h.pada DESC, h.id DESC LIMIT ${batas})
      UNION ALL
      (SELECT p.jenis, p.detail, p.pada FROM crm_wa_chat c CROSS JOIN LATERAL (
         SELECT CASE WHEN x.masuk THEN 'wa_balas' WHEN x.status = 'gagal' THEN 'wa_sapa_gagal' WHEN x.status = 'dibaca' THEN 'wa_sapa_dibaca' ELSE 'wa_sapa' END AS jenis,
                left(x.teks, 160) AS detail, x.pada, x.id
           FROM crm_wa_pesan x WHERE x.chat_id = c.id AND (x.masuk OR x.jenis = 'template') ORDER BY x.id DESC LIMIT ${batas}) p
        WHERE c.user_id = ${userId})
    ) s(jenis, detail, pada) ORDER BY pada DESC LIMIT ${batas}`;
  return [...b];
}

/** Kejadian terakhir tiap akun di satu halaman CRM (satu query, tanpa N+1). */
export async function jejakTerakhir(ids: number[]): Promise<Map<number, Kejadian>> {
  if (!ids.length) return new Map();
  const sql = await db();
  const b = await sql<(Kejadian & { userId: number })[]>`
    SELECT i.id AS "userId", j.jenis, j.detail, j.pada FROM unnest(${ids}::int[]) i(id)
      CROSS JOIN LATERAL (SELECT jenis, detail, pada FROM jejak_akun WHERE user_id = i.id ORDER BY pada DESC, id DESC LIMIT 1) j`;
  return new Map(b.map((x) => [x.userId, x]));
}

export async function hapusJejakLama(kini = sekarang()): Promise<number> {
  const sql = await db();
  return (await sql`DELETE FROM jejak_akun WHERE pada < ${kini - RETENSI_HARI * 86400}`).count;
}

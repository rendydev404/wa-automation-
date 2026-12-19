import "server-only";
import { uang } from "./format";
import { kanalSah, labelKanal } from "./harga";
import { JEJAK, type Kejadian } from "./jejak-akun";

const LAIN: Record<string, string> = {
  daftar: "Mendaftar",
  tagihan_dibuat: "Membuat tagihan",
  tagihan_lunas: "Pembayaran berhasil",
  tagihan_kedaluwarsa: "Tagihan kedaluwarsa, tidak dibayar",
  email_tagihan: "Email pengingat pembayaran terkirim",
  chat_staf: "Dihubungi staf lewat WhatsApp",
  wa_sapa: "Sapaan WhatsApp resmi terkirim",
  wa_sapa_dibaca: "Sapaan WhatsApp resmi dibaca",
  wa_sapa_gagal: "Sapaan WhatsApp resmi gagal terkirim",
  wa_balas: "Membalas di WhatsApp resmi",
};
const BAIK = new Set(["tagihan_lunas", "wa_tersambung", "wa_balas"]);
const BURUK = new Set(["tagihan_kedaluwarsa", "tagihan_gagal", "tagihan_ditolak", "tagihan_dibatalkan", "wa_terputus", "kuota_habis", "wa_sapa_gagal"]);

/** Satu kejadian garis waktu -> kalimat untuk staf. */
export function sebutKejadian(k: Kejadian): { teks: string; rinci: string | null; nada: string } {
  let rinci = k.detail;
  if (k.jenis.startsWith("tagihan_") && rinci?.includes("|")) {
    const [kanal, jumlah, ...nama] = rinci.split("|").reverse();
    rinci = `${nama.reverse().join("|")} ${uang(Number(jumlah))}${kanalSah(kanal) ? ` lewat ${labelKanal(kanal)}` : ""}`;
  }
  return {
    teks: (JEJAK as Record<string, string>)[k.jenis] ?? LAIN[k.jenis] ?? k.jenis,
    rinci,
    nada: BAIK.has(k.jenis) ? "bg-success" : BURUK.has(k.jenis) ? "bg-danger" : "bg-line-strong",
  };
}

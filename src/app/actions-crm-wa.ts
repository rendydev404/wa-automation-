"use server";

import { revalidatePath } from "next/cache";
import { catatFitur } from "@/lib/analitik";
import { terlaluSering } from "@/lib/batas";
import type { SetelanOtomatis } from "@/lib/crm-wa-def";
import { modeMesin } from "@/lib/mode";
import { PenggunaError, catatLog } from "@/lib/pengguna";
import { type User, requireStaf } from "@/lib/session";

/**
 * Aksi WhatsApp resmi CRM (SendWia, src/lib/crm-wa.ts). Semua khusus staf; API key & rahasia webhook tidak pernah
 * dikirim balik ke browser.
 */
export interface HasilCrmWa {
  ok: boolean;
  pesan?: string;
  /** Akun SendWia punya lebih dari satu nomor Official: staf memilih. */
  pilihan?: { id: string; nama: string; nomor: string }[];
  /** Template yang gagal diajukan beserta alasannya. */
  gagal?: string[];
}

const idSah = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v > 0;

async function jalan(fn: (staf: User) => Promise<Omit<HasilCrmWa, "ok"> & { ok?: boolean }>, segarkan = true): Promise<HasilCrmWa> {
  const staf = await requireStaf();
  if (modeMesin()) return { ok: false, pesan: "Hanya di ChatGerCep pusat." };
  if (await terlaluSering(`crm-wa:${staf.id}`, 120, 600_000)) return { ok: false, pesan: "Terlalu sering. Tunggu beberapa menit." };
  try {
    const r = await fn(staf);
    if (segarkan) revalidatePath("/admin/crm", "layout");
    return { ok: true, ...r };
  } catch (e) {
    if (e instanceof PenggunaError) return { ok: false, pesan: e.message };
    console.error("[crm-wa]", e instanceof Error ? e.message : e);
    return { ok: false, pesan: e instanceof Error && e.message.startsWith("RAHASIA_KREDENSIAL") ? e.message : "Terjadi kesalahan. Coba lagi." };
  }
}

/** Setelan & sakelar sapaan otomatis. Menyalakan = sistem mengirim pesan berbayar (dikonfirmasi di kartu). */
export async function crmWaOtomatisAction(setelan: SetelanOtomatis): Promise<HasilCrmWa> {
  return jalan(async (staf) => {
    const { simpanOtomatis } = await import("@/lib/crm-wa-otomatis");
    const s = await simpanOtomatis(setelan);
    await catatLog(staf, "crm_wa_otomatis", null, `${s.aktif ? "nyala" : "mati"}, ${s.batasHari} pesan & Rp${s.anggaranHari} per hari, ${s.keadaan.join("+")}`);
    catatFitur(staf.id, "admin.crm_wa_otomatis");
    return { pesan: s.aktif ? "Tersimpan. Sapaan otomatis menyala." : "Tersimpan. Sapaan otomatis mati." };
  });
}

/** Balasan pelanggan: dipindahkan ke nomor CS (true) atau dijawab AI di nomor resmi (false). */
export async function crmWaPindahAction(aktif: boolean): Promise<HasilCrmWa> {
  return jalan(async (staf) => {
    await (await import("@/lib/crm-wa")).setPindah(aktif === true);
    await catatLog(staf, "crm_wa_pindah", null, aktif ? "ke nomor CS" : "AI di nomor resmi");
    catatFitur(staf.id, "admin.crm_wa_pindah");
    return { pesan: "Tersimpan." };
  });
}

export async function crmWaBalasAction(chatId: number, teks: string, kunci: string): Promise<HasilCrmWa> {
  if (!idSah(chatId) || typeof teks !== "string" || typeof kunci !== "string") return { ok: false, pesan: "Data tidak valid." };
  return jalan(
    async (staf) => {
      await (await import("@/lib/crm-wa")).balasChat(staf, chatId, teks, kunci);
      catatFitur(staf.id, "admin.crm_wa_balas");
      return {};
    },
    false,
  );
}

export async function crmWaDibacaAction(chatId: number): Promise<void> {
  await requireStaf();
  if (idSah(chatId)) await (await import("@/lib/crm-wa")).tandaiDibaca(chatId);
}

export async function crmWaSambungAction(_lalu: HasilCrmWa | null, form: FormData): Promise<HasilCrmWa> {
  return jalan(async (staf) => {
    const { sambungkan } = await import("@/lib/crm-wa");
    const r = await sambungkan(String(form.get("api_key") ?? "").slice(0, 300), String(form.get("akun") ?? "").slice(0, 100) || undefined);
    if (r.pilihan) return { pilihan: r.pilihan, pesan: "Ada lebih dari satu nomor Official. Pilih nomor untuk CRM." };
    await catatLog(staf, "crm_wa_sambung", r.nomor || null, r.nama);
    catatFitur(staf.id, "admin.crm_wa_sambung");
    return { pesan: `Tersambung ke ${r.nama}.` };
  });
}

export async function crmWaPutusAction(): Promise<HasilCrmWa> {
  return jalan(async (staf) => {
    await (await import("@/lib/crm-wa")).putuskan();
    await catatLog(staf, "crm_wa_putus", null);
    catatFitur(staf.id, "admin.crm_wa_putus");
    return { pesan: "Sambungan dilepas." };
  });
}

export async function crmWaTemplatAction(aksi: "ajukan" | "sinkron"): Promise<HasilCrmWa> {
  return jalan(async (staf) => {
    const { ajukanTemplat, sinkronTemplat } = await import("@/lib/crm-wa");
    if (aksi !== "ajukan") {
      await sinkronTemplat();
      return { pesan: "Status diperbarui." };
    }
    const r = await ajukanTemplat();
    await catatLog(staf, "crm_wa_templat", null, `${r.diajukan} diajukan, ${r.gagal.length} gagal`);
    // Bukan throw: yang berhasil diajukan harus langsung tampil statusnya.
    if (r.gagal.length) return { ok: false, pesan: `${r.diajukan} template diajukan, ${r.gagal.length} ditolak:`, gagal: r.gagal };
    catatFitur(staf.id, "admin.crm_wa_templat");
    return { pesan: r.diajukan ? `${r.diajukan} template diajukan ke Meta.` : "Semua template sudah diajukan." };
  });
}

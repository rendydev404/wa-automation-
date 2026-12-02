"use client";

import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown, Sparkles, TriangleAlert } from "lucide-react";
import { angka } from "@/lib/format";
import { MAKS_INSTRUKSI, TEMPLAT_AI, sisaPenanda, slugTemplatSah } from "@/lib/templat-ai-def";
import { useBahasa } from "./bahasa";

/**
 * Kolom "Instruksi khusus" nomor + pemilih template AI per jenis usaha (sama dengan langkah 4 di landing page industri).
 * Template dimuat saat tombol ditekan (bukan bersama halaman). Pengunjung yang datang dari LP industri sudah terpilih
 * jenis usahanya (localStorage `cg_industry`, ditulis lp.js). Penanda [...] yang belum diganti ditampilkan di sini dan
 * ditolak saat disimpan (ubahNomorAction), supaya isian contoh tidak terbaca AI sebagai fakta.
 */
export function InstruksiNomor({ awal }: { awal: string }) {
  const { b, t } = useBahasa();
  const [teks, setTeks] = useState(awal);
  const [jenis, setJenis] = useState("");
  const [bukaMenu, setBukaMenu] = useState(false);
  const [tanya, setTanya] = useState(false); // konfirmasi menimpa isi yang sudah ada
  const [muat, setMuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const area = useRef<HTMLTextAreaElement>(null);
  const wadahMenu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      const dariLp = localStorage.getItem("cg_industry");
      // eslint-disable-next-line react-hooks/set-state-in-effect -- nilai awal dari localStorage hanya bisa dibaca setelah hidrasi
      if (slugTemplatSah(dariLp)) setJenis(dariLp);
    } catch {
      /* penyimpanan diblokir: pilih manual */
    }
  }, []);

  useEffect(() => {
    if (!bukaMenu) return;
    const tutupLuar = (e: MouseEvent) => {
      if (wadahMenu.current && !wadahMenu.current.contains(e.target as Node)) setBukaMenu(false);
    };
    const tutupEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") setBukaMenu(false);
    };
    document.addEventListener("mousedown", tutupLuar);
    document.addEventListener("keydown", tutupEsc);
    return () => {
      document.removeEventListener("mousedown", tutupLuar);
      document.removeEventListener("keydown", tutupEsc);
    };
  }, [bukaMenu]);

  const penanda = sisaPenanda(teks);
  const opsiTemplat = [
    ...TEMPLAT_AI.map((x) => ({ nilai: x.slug, label: b === "en" ? x.labelEn : x.label })),
    { nilai: "lainnya", label: t("Lainnya (tulis sendiri)", "Other (write your own)") },
  ];
  const labelTerpilih = opsiTemplat.find((o) => o.nilai === jenis)?.label ?? "";

  async function pakai() {
    setTanya(false);
    setGalat(null);
    setMuat(true);
    try {
      const r = await fetch(`/api/templat-ai?jenis=${encodeURIComponent(jenis)}`);
      const d = (await r.json().catch(() => ({}))) as { teks?: string; error?: string };
      if (!r.ok || !d.teks) throw new Error(d.error || t("Template gagal dimuat. Coba lagi.", "Couldn't load the template. Try again."));
      setTeks(d.teks);
      // Arahkan langsung ke isian pertama yang perlu diganti.
      requestAnimationFrame(() => {
        const el = area.current;
        if (!el) return;
        const i = d.teks!.indexOf("[");
        el.focus();
        if (i >= 0) el.setSelectionRange(i, d.teks!.indexOf("]", i) + 1);
        el.scrollTop = 0;
      });
    } catch (e) {
      setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      setMuat(false);
    }
  }

  return (
    <div className="flex h-full flex-col">
      <div className="mb-1.5 flex items-baseline justify-between gap-2">
        <label htmlFor="instruksi" className="label mb-0">
          {t("Instruksi khusus", "Custom instructions")} <span className="font-normal text-faint">{t("(opsional)", "(optional)")}</span>
        </label>
        <span className="hint shrink-0 tabular-nums">
          {angka(teks.length, b)}/{angka(MAKS_INSTRUKSI, b)}
        </span>
      </div>

      <div className="mb-3 rounded-xl border border-line bg-subtle/60 p-3">
        <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
              <Sparkles className="size-3.5 shrink-0 text-accent" aria-hidden />
              <span>{t("Template AI per jenis usaha", "AI template by business type")}</span>
            </p>
            <p className="mt-0.5 text-[12px] leading-snug text-muted">
              {t(
                "Pilih jenis usaha untuk isi cepat, lalu ganti semua tanda [ ... ] dengan data Anda.",
                "Pick a business type to prefill, then replace every [ ... ] with your business details.",
              )}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <div ref={wadahMenu} className="relative min-w-[190px] flex-1 sm:w-52 sm:flex-none">
              <button
                type="button"
                aria-haspopup="listbox"
                aria-expanded={bukaMenu}
                aria-label={t("Jenis usaha", "Business type")}
                onClick={() => setBukaMenu((v) => !v)}
                className="field flex h-9 w-full items-center justify-between gap-2 px-3 py-0 text-left text-[13px]"
              >
                <span className={`truncate ${labelTerpilih ? "text-fg" : "text-muted"}`}>
                  {labelTerpilih || t("Pilih jenis usaha…", "Choose business type…")}
                </span>
                <ChevronDown className={`size-4 shrink-0 text-muted transition-transform ${bukaMenu ? "rotate-180" : ""}`} aria-hidden />
              </button>
              {bukaMenu && (
                <div
                  role="listbox"
                  aria-label={t("Jenis usaha", "Business type")}
                  className="absolute right-0 left-0 z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-line-strong bg-surface p-1 shadow-lg"
                >
                  {opsiTemplat.map((o) => {
                    const aktif = jenis === o.nilai;
                    return (
                      <button
                        key={o.nilai}
                        type="button"
                        role="option"
                        aria-selected={aktif}
                        onClick={() => {
                          setJenis(o.nilai);
                          setTanya(false);
                          setBukaMenu(false);
                        }}
                        className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors ${
                          aktif ? "bg-accent-soft/70 font-semibold text-accent" : "text-fg hover:bg-subtle"
                        }`}
                      >
                        <span className="truncate">{o.label}</span>
                        {aktif && <Check className="size-3.5 shrink-0 text-accent" aria-hidden />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {jenis !== "lainnya" && !tanya && (
              <button
                type="button"
                disabled={!jenis || muat}
                onClick={() => (teks.trim() ? setTanya(true) : pakai())}
                className="btn btn-ghost h-9 shrink-0 px-3 text-[13px]"
              >
                {muat ? t("Memuat…", "Loading…") : t("Pakai template", "Use template")}
              </button>
            )}
          </div>
        </div>
        {jenis === "lainnya" && (
          <p className="mt-2 text-[12px] text-muted">
            {t("Belum ada template untuk jenis usaha ini. Tulis instruksi sendiri di kolom bawah.", "No template for this type yet. Write your own instructions below.")}
          </p>
        )}
        {tanya && (
          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-warning/30 bg-warning-soft/50 px-3 py-2">
            <span className="text-[12.5px] font-medium text-warning">{t("Isi instruksi sekarang akan diganti.", "Your current instructions will be replaced.")}</span>
            <span className="flex items-center gap-1.5">
              <button type="button" onClick={pakai} className="btn btn-primary h-8 px-3 text-[12.5px]">
                {t("Ganti", "Replace")}
              </button>
              <button type="button" onClick={() => setTanya(false)} className="btn btn-ghost h-8 px-3 text-[12.5px]">
                {t("Batal", "Cancel")}
              </button>
            </span>
          </div>
        )}
        {galat && <p className="mt-2 text-[12.5px] text-danger">{galat}</p>}
      </div>

      <textarea
        ref={area}
        id="instruksi"
        name="instruksi"
        rows={teks.length > 400 ? 12 : 7}
        maxLength={MAKS_INSTRUKSI}
        value={teks}
        onChange={(e) => setTeks(e.target.value)}
        placeholder={t(
          "Contoh: Sapa pelanggan dengan ramah dan jawab singkat. Untuk permintaan penawaran, tanyakan dulu kebutuhannya.",
          "E.g. Greet customers warmly and keep answers short. For quote requests, ask about their needs first.",
        )}
        className="field min-h-[160px] flex-1 resize-y font-[inherit] leading-relaxed"
      />
      <p className="hint mt-1.5">
        {t(
          "Gaya bicara, alur, dan batasan khusus nomor ini. Data lengkap (katalog, harga, jadwal) tetap taruh juga di Informasi Usaha.",
          "Tone, flows, and limits for this number. Keep the full facts (catalog, prices, schedule) in Business Info too.",
        )}
      </p>
      {penanda.length > 0 && (
        <p role="status" className="mt-2 flex gap-2 rounded-xl border border-warning/30 bg-warning-soft/60 px-3 py-2 text-[12.5px] leading-relaxed text-warning">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {t(
              `Masih ada ${penanda.length} bagian bertanda [ ... ] yang perlu diganti dengan data Anda atau dihapus sebelum disimpan, misalnya ${penanda[0]}.`,
              `${penanda.length} part(s) marked [ ... ] still need your details (or deleting) before saving, e.g. ${penanda[0]}.`,
            )}
          </span>
        </p>
      )}
    </div>
  );
}

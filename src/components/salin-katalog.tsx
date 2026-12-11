"use client";

import { useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowRight, Check, CircleAlert, CircleCheck, Copy, ImagePlus, Loader2, Smartphone, X } from "lucide-react";
import Link from "@/components/link";
import type { Produk } from "@/lib/katalog-def";
import type { HasilSalin, TujuanSalin } from "@/lib/katalog-salin";
import { useBahasa } from "./bahasa";
import { useTurOpsional } from "./tur";
import { TUR_SALIN_KATALOG } from "./isi-tur";

type Hasil = { id: number } & ({ ok: true; hasil: HasilSalin } | { ok: false; error: string });

const kunci = (s: string) => s.trim().toLowerCase();

/**
 * Tombol + dialog "Salin ke nomor lain": pilih nomor tujuan (bisa lebih dari satu) dan produk yang disalin. Daftar
 * nomor tujuan baru diambil saat dialog dibuka. Materi jawaban Katalog Pintar ikut bila nomor tujuan juga punya
 * Katalog Pintar aktif.
 */
export function SalinKatalog({ numberId, produk, pintar, satu, ikon = false }: { numberId: number; produk: Produk[]; pintar: boolean; satu?: Produk; ikon?: boolean }) {
  const [buka, setBuka] = useState(false);
  const { t } = useBahasa();
  const tur = useTurOpsional();
  // Datang dari pengumuman "Fitur baru" (?tur=salin-katalog): buka tab Katalog, putar sorotannya, buang parameternya.
  const turDiminta = useSearchParams().get("tur") === "salin-katalog" && !ikon;
  useEffect(() => {
    if (!turDiminta) return;
    let lanjut: ReturnType<typeof setTimeout> | undefined;
    const id = setTimeout(() => {
      window.dispatchEvent(new CustomEvent("nomor:tab", { detail: "katalog" }));
      lanjut = setTimeout(() => {
        tur?.mulai("salin-katalog", TUR_SALIN_KATALOG(t));
        const u = new URL(location.href);
        u.searchParams.delete("tur");
        history.replaceState(history.state, "", u);
      }, 450);
    }, 900);
    return () => {
      clearTimeout(id);
      clearTimeout(lanjut);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [turDiminta]);
  return (
    <>
      {ikon ? (
        <button
          type="button"
          data-tur="salin-katalog-satu"
          data-analitik="Katalog: salin satu produk"
          aria-label={t(`Salin ${satu?.nama ?? ""} ke nomor lain`, `Copy ${satu?.nama ?? ""} to another number`)}
          title={t("Salin ke nomor lain", "Copy to another number")}
          onClick={() => setBuka(true)}
          className="grid size-9 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg sm:size-8"
        >
          <Copy className="size-4" aria-hidden />
        </button>
      ) : (
        <button type="button" data-tur="salin-katalog" data-analitik="Katalog: buka salin ke nomor lain" onClick={() => setBuka(true)} disabled={!produk.length} className="btn btn-ghost border border-line">
          <Copy className="size-4" aria-hidden /> {t("Salin ke nomor lain", "Copy to another number")}
        </button>
      )}
      {buka && <DialogSalin numberId={numberId} produk={produk} pintar={pintar} awal={satu ? [satu.id] : produk.map((p) => p.id)} tutup={() => setBuka(false)} />}
    </>
  );
}

function DialogSalin({ numberId, produk, pintar, awal, tutup }: { numberId: number; produk: Produk[]; pintar: boolean; awal: number[]; tutup: () => void }) {
  const { t } = useBahasa();
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  const router = useRouter();
  const [tujuan, setTujuan] = useState<TujuanSalin[] | null>(null);
  const [galatMuat, setGalatMuat] = useState("");
  const [ke, setKe] = useState<number[]>([]);
  const [pilih, setPilih] = useState<number[]>(awal);
  const [timpa, setTimpa] = useState(false);
  const [galat, setGalat] = useState("");
  const [hasil, setHasil] = useState<Hasil[] | null>(null);
  const [sedang, mulai] = useTransition();

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    const ctl = new AbortController();
    fetch(`/api/katalog/salin?number_id=${numberId}`, { signal: ctl.signal })
      .then(async (r) => {
        const d = (await r.json().catch(() => ({}))) as { tujuan?: TujuanSalin[]; error?: string };
        if (!r.ok || !d.tujuan) throw new Error(d.error ?? "");
        setTujuan(d.tujuan);
        if (d.tujuan.length === 1) setKe([d.tujuan[0].id]); // satu-satunya pilihan: langsung terpilih
      })
      .catch((e: Error) => {
        if (e.name !== "AbortError") setGalatMuat(e.message || t("Daftar nomor gagal dimuat. Coba lagi.", "Couldn't load the numbers. Please try again."));
      });
    return () => ctl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [numberId]);

  const dipilih = produk.filter((p) => pilih.includes(p.id));
  const tujuanDipilih = (tujuan ?? []).filter((x) => ke.includes(x.id));
  // Produk yang namanya sudah ada di salah satu nomor tujuan yang dipilih.
  const namaAda = new Set(tujuanDipilih.flatMap((x) => x.nama));
  const bentrok = dipilih.filter((p) => namaAda.has(kunci(p.nama)));
  const jumlahMateri = dipilih.reduce((n, p) => n + (p.materi?.length ?? 0), 0);
  const tanpaMateri = pintar && jumlahMateri > 0 ? tujuanDipilih.filter((x) => !x.pintar) : [];
  const semua = pilih.length === produk.length;

  const ubahKe = (x: number) => setKe((k) => (k.includes(x) ? k.filter((y) => y !== x) : [...k, x]));
  const ubahPilih = (x: number) => setPilih((k) => (k.includes(x) ? k.filter((y) => y !== x) : [...k, x]));

  function salin() {
    setGalat("");
    mulai(async () => {
      try {
        const r = await fetch("/api/katalog/salin", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ number_id: numberId, ke, produk: pilih, timpa }),
        });
        const d = (await r.json().catch(() => ({}))) as { hasil?: Hasil[]; error?: string };
        if (!r.ok || !d.hasil) return setGalat(d.error ?? t(`Gagal menyalin (HTTP ${r.status}).`, `Couldn't copy (HTTP ${r.status}).`));
        setHasil(d.hasil);
        router.refresh();
      } catch {
        setGalat(t("Koneksi terputus. Coba lagi.", "Connection lost. Please try again."));
      }
    });
  }

  const tutupDialog = () => {
    ref.current?.close();
    tutup();
  };

  const namaTujuan = (x: number) => tujuan?.find((y) => y.id === x)?.label ?? `#${x}`;

  return (
    <dialog
      ref={ref}
      aria-labelledby={`${id}-judul`}
      onCancel={(e) => {
        e.preventDefault();
        if (!sedang) tutupDialog();
      }}
      className="m-auto w-[min(560px,calc(100vw-2rem))] max-w-none rounded-2xl bg-surface p-0 text-fg shadow-pop backdrop:bg-black/50 backdrop:backdrop-blur-[2px] max-sm:mb-0 max-sm:w-full max-sm:rounded-b-none"
    >
      <div className="animate-masuk flex max-h-[calc(100dvh-2rem)] flex-col">
        <div className="flex items-start justify-between gap-3 border-b border-line px-5 pt-5 pb-4">
          <div className="min-w-0">
            <h2 id={`${id}-judul`} className="flex items-center gap-2 text-[17px] font-semibold tracking-tight">
              <Copy className="size-4 text-accent" aria-hidden /> {t("Salin katalog ke nomor lain", "Copy catalog to another number")}
            </h2>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {pintar
                ? t("Produk, foto, dan materi jawaban (brosur, video, PDF) disalin apa adanya. Katalog nomor ini tidak berubah.", "Products, photos, and answer materials (brochures, videos, PDFs) are copied as is. This number's catalog stays the same.")
                : t("Produk dan fotonya disalin apa adanya. Katalog nomor ini tidak berubah.", "Products and their photos are copied as is. This number's catalog stays the same.")}
            </p>
          </div>
          <button type="button" onClick={tutupDialog} disabled={sedang} aria-label={t("Tutup", "Close")} className="-mt-1 -mr-1 grid size-9 shrink-0 place-items-center rounded-lg text-faint hover:bg-subtle hover:text-fg">
            <X className="size-4" aria-hidden />
          </button>
        </div>

        {hasil ? (
          <div className="overflow-y-auto px-5 py-4">
            <ul className="space-y-2">
              {hasil.map((h) => (
                <li key={h.id} className={`flex items-start gap-3 rounded-xl border px-3.5 py-3 ${h.ok ? "border-success/30 bg-success-soft/40" : "border-danger/25 bg-danger-soft"}`}>
                  {h.ok ? <CircleCheck className="mt-0.5 size-5 shrink-0 text-success" aria-hidden /> : <CircleAlert className="mt-0.5 size-5 shrink-0 text-danger" aria-hidden />}
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[13.5px] font-semibold">{namaTujuan(h.id)}</p>
                    <p className={`text-[12.5px] ${h.ok ? "text-muted" : "text-danger"}`}>{h.ok ? ringkas(h.hasil, t) : h.error}</p>
                  </div>
                  {h.ok && (
                    <Link href={`/nomor/${h.id}#katalog`} onClick={tutupDialog} className="shrink-0 self-center text-[12.5px] font-semibold text-accent hover:underline">
                      {t("Lihat", "View")} <ArrowRight className="inline size-3.5" aria-hidden />
                    </Link>
                  )}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex justify-end pb-[env(safe-area-inset-bottom)]">
              <button type="button" onClick={tutupDialog} className="btn btn-primary">
                {t("Selesai", "Done")}
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4">
              <section>
                <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">{t("1. Salin ke nomor", "1. Copy to number")}</p>
                {galatMuat ? (
                  <p className="mt-2 text-[13px] text-danger">{galatMuat}</p>
                ) : !tujuan ? (
                  <div className="mt-2 space-y-2" aria-busy>
                    {[0, 1].map((i) => (
                      <div key={i} className="h-[58px] animate-denyut rounded-xl bg-subtle" />
                    ))}
                  </div>
                ) : !tujuan.length ? (
                  <div className="mt-2 rounded-xl border border-dashed border-line-strong px-4 py-5 text-center">
                    <p className="text-[13px] font-semibold">{t("Belum ada nomor lain di akun ini", "There's no other number in this account yet")}</p>
                    <p className="mt-0.5 text-[12.5px] text-muted">{t("Tambahkan nomor WhatsApp kedua dulu, lalu salin katalog ini ke sana.", "Add a second WhatsApp number first, then copy this catalog there.")}</p>
                  </div>
                ) : (
                  <ul className="mt-2 space-y-2">
                    {tujuan.map((x) => {
                      const on = ke.includes(x.id);
                      return (
                        <li key={x.id}>
                          <label className={`flex cursor-pointer items-center gap-3 rounded-xl border px-3.5 py-2.5 transition-colors ${on ? "border-accent bg-accent-soft/30" : "border-line hover:border-line-strong"}`}>
                            <input type="checkbox" checked={on} onChange={() => ubahKe(x.id)} className="peer sr-only" />
                            <Kotak on={on} />
                            <span className="grid size-9 shrink-0 place-items-center rounded-full bg-subtle text-muted">
                              <Smartphone className="size-4" aria-hidden />
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13.5px] font-semibold">{x.label}</span>
                              <span className="block text-[12px] text-muted tabular-nums">
                                {x.wa && x.label !== `+${x.wa}` ? `+${x.wa} · ` : ""}
                                {x.jumlah ? t(`${x.jumlah} produk`, `${x.jumlah} ${x.jumlah === 1 ? "product" : "products"}`) : t("Katalog masih kosong", "Catalog is empty")}
                              </span>
                            </span>
                            {pintar && (
                              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${x.pintar ? "bg-violet-500/10 text-violet-600 dark:text-violet-300" : "bg-subtle text-faint"}`}>
                                {x.pintar ? t("Katalog Pintar", "Smart Catalog") : t("Tanpa materi", "No materials")}
                              </span>
                            )}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              <section>
                <div className="flex items-center justify-between gap-2">
                  <p className="text-[12px] font-semibold tracking-wide text-muted uppercase">
                    {t("2. Produk yang disalin", "2. Products to copy")}{" "}
                    <span className="tabular-nums">
                      ({pilih.length}/{produk.length})
                    </span>
                  </p>
                  {produk.length > 1 && (
                    <button type="button" onClick={() => setPilih(semua ? [] : produk.map((p) => p.id))} className="text-[12.5px] font-semibold text-accent hover:underline">
                      {semua ? t("Kosongkan", "Clear all") : t("Pilih semua", "Select all")}
                    </button>
                  )}
                </div>
                <ul data-analitik-privat className="mt-2 max-h-[300px] divide-y divide-line overflow-y-auto rounded-xl border border-line">
                  {produk.map((p) => {
                    const on = pilih.includes(p.id);
                    const n = p.materi?.length ?? 0;
                    return (
                      <li key={p.id}>
                        <label className="flex cursor-pointer items-center gap-3 px-3 py-2 hover:bg-subtle/50">
                          <input type="checkbox" checked={on} onChange={() => ubahPilih(p.id)} className="peer sr-only" />
                          <Kotak on={on} />
                          <span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-lg bg-subtle">
                            {p.adaFoto ? (
                              // eslint-disable-next-line @next/next/no-img-element -- foto privat dari API sendiri (perlu sesi)
                              <img src={`/api/katalog/foto?id=${p.id}&v=${p.diubah}`} alt="" className="size-full object-cover" loading="lazy" />
                            ) : (
                              <ImagePlus className="size-4 text-faint" aria-hidden />
                            )}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-[13px] font-semibold">{p.nama}</span>
                            <span className="block truncate text-[11.5px] text-muted">
                              {pintar && n > 0 ? t(`${n} materi jawaban`, `${n} answer ${n === 1 ? "material" : "materials"}`) : p.harga === null ? t("Harga tanya admin", "Price on request") : `Rp${p.harga.toLocaleString("id-ID")}`}
                            </span>
                          </span>
                          {namaAda.has(kunci(p.nama)) && (
                            <span className="shrink-0 rounded-md bg-warning-soft px-1.5 py-0.5 text-[10.5px] font-bold text-warning">{t("Sudah ada", "Exists")}</span>
                          )}
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </section>

              {bentrok.length > 0 && (
                <section className="rounded-xl border border-warning/30 bg-warning-soft/40 p-3.5">
                  <p className="text-[13px] font-semibold">
                    {t(`${bentrok.length} produk sudah ada di nomor tujuan (nama sama). Mau diapakan?`, `${bentrok.length} ${bentrok.length === 1 ? "product already exists" : "products already exist"} on the target (same name). What should happen?`)}
                  </p>
                  <div className="mt-2 space-y-1.5">
                    <Pilihan on={!timpa} pilih={() => setTimpa(false)} judul={t("Lewati", "Skip")} ket={t("Produk di nomor tujuan dibiarkan apa adanya.", "Products on the target number stay as they are.")} />
                    <Pilihan
                      on={timpa}
                      pilih={() => setTimpa(true)}
                      judul={t("Perbarui", "Update")}
                      ket={pintar ? t("Diganti dengan versi nomor ini, termasuk foto & materi jawabannya.", "Replaced with this number's version, including photo & answer materials.") : t("Diganti dengan versi nomor ini, termasuk fotonya.", "Replaced with this number's version, including the photo.")}
                    />
                  </div>
                </section>
              )}

              {tanpaMateri.length > 0 && (
                <p className="flex items-start gap-2 rounded-lg bg-subtle px-3 py-2 text-[12.5px] text-muted">
                  <CircleAlert className="mt-0.5 size-4 shrink-0 text-faint" aria-hidden />
                  <span>
                    {t(
                      `Katalog Pintar belum aktif di ${tanpaMateri.map((x) => x.label).join(", ")}: hanya produk & foto yang disalin, materi jawaban tidak ikut.`,
                      `Smart Catalog isn't active on ${tanpaMateri.map((x) => x.label).join(", ")}: only products & photos are copied, answer materials are left out.`,
                    )}
                  </span>
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2 border-t border-line px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[12.5px] text-muted">
                {galat ? (
                  <span role="alert" className="font-medium text-danger">
                    {galat}
                  </span>
                ) : ke.length && pilih.length ? (
                  t(
                    `${pilih.length} produk${pintar && jumlahMateri ? ` (${jumlahMateri} materi)` : ""} → ${ke.length} nomor`,
                    `${pilih.length} ${pilih.length === 1 ? "product" : "products"}${pintar && jumlahMateri ? ` (${jumlahMateri} materials)` : ""} → ${ke.length} ${ke.length === 1 ? "number" : "numbers"}`,
                  )
                ) : !ke.length ? (
                  t("Pilih nomor tujuan dulu.", "Choose a target number first.")
                ) : (
                  t("Pilih minimal satu produk.", "Choose at least one product.")
                )}
              </p>
              <div className="flex gap-2">
                <button type="button" onClick={tutupDialog} disabled={sedang} className="btn btn-ghost flex-1 sm:flex-none">
                  {t("Batal", "Cancel")}
                </button>
                <button type="button" data-analitik="Katalog: salin ke nomor lain" onClick={salin} disabled={sedang || !ke.length || !pilih.length} className="btn btn-primary flex-1 sm:flex-none">
                  {sedang ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Copy className="size-4" aria-hidden />}
                  {sedang ? t("Menyalin…", "Copying…") : t("Salin sekarang", "Copy now")}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}

function ringkas(h: HasilSalin, t: (id: string, en: string) => string): string {
  const bagian: string[] = [];
  if (h.baru) bagian.push(t(`${h.baru} produk baru`, `${h.baru} new ${h.baru === 1 ? "product" : "products"}`));
  if (h.diperbarui) bagian.push(t(`${h.diperbarui} diperbarui`, `${h.diperbarui} updated`));
  if (h.materi) bagian.push(t(`${h.materi} materi`, `${h.materi} ${h.materi === 1 ? "material" : "materials"}`));
  if (h.dilewati) bagian.push(t(`${h.dilewati} dilewati (sudah ada)`, `${h.dilewati} skipped (already there)`));
  return bagian.length ? t(`Berhasil: ${bagian.join(", ")}.`, `Done: ${bagian.join(", ")}.`) : t("Tidak ada yang berubah.", "Nothing changed.");
}

function Kotak({ on }: { on: boolean }) {
  return (
    <span aria-hidden className={`grid size-5 shrink-0 place-items-center rounded-md border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 ${on ? "border-accent bg-accent text-white" : "border-line-strong bg-surface"}`}>
      {on && <Check className="size-3.5" strokeWidth={3} />}
    </span>
  );
}

function Pilihan({ on, pilih, judul, ket }: { on: boolean; pilih: () => void; judul: string; ket: string }) {
  return (
    <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-1 py-1">
      <input type="radio" checked={on} onChange={pilih} className="peer sr-only" />
      <span aria-hidden className={`mt-0.5 grid size-4 shrink-0 place-items-center rounded-full border-2 peer-focus-visible:ring-2 peer-focus-visible:ring-accent/50 ${on ? "border-accent" : "border-line-strong"}`}>
        {on && <span className="size-2 rounded-full bg-accent" />}
      </span>
      <span className="text-[12.5px]">
        <span className="font-semibold">{judul}</span> <span className="text-muted">· {ket}</span>
      </span>
    </label>
  );
}

"use client";

import type { ReactNode } from "react";
import { useSearchParams } from "next/navigation";
import { type DataMaskot } from "@/components/maskot/pesan";
import { Maskot } from "@/components/maskot/maskot";
import type { IsiTur } from "@/components/tur";
import { PILIHAN_PERIODE, bacaPeriode, type Periode } from "@/lib/periode";

/**
 * Pindah periode Ringkasan tanpa permintaan ke server: angka keenam periode sudah dikirim dalam satu tampilan, jadi
 * tombol periode hanya mengganti URL (?periode=, lewat history API yang terhubung ke router Next) dan bagian yang
 * tampil. Tidak ada render ulang server, tidak ada kerangka loading, tidak ada query database.
 */
export function usePeriode(): Periode {
  return bacaPeriode(useSearchParams().get("periode"));
}

/** Pemilih periode. Tetap tautan biasa (bisa dibuka di tab baru / dibagikan); klik biasa diganti di tempat. */
export function PilihPeriode() {
  const aktif = usePeriode();
  return (
    <nav aria-label="Periode angka" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      <ul className="inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
        {PILIHAN_PERIODE.map((p) => {
          const ya = p.id === aktif;
          const href = p.id === "semua" ? "/admin" : `/admin?periode=${p.id}`;
          return (
            <li key={p.id}>
              <a
                href={href}
                onClick={(e) => {
                  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
                  e.preventDefault();
                  const u = new URL(window.location.href);
                  if (p.id === "semua") u.searchParams.delete("periode");
                  else u.searchParams.set("periode", p.id);
                  window.history.replaceState(null, "", u.pathname + u.search + u.hash);
                }}
                aria-current={ya ? "true" : undefined}
                data-analitik={`Periode ${p.label}`}
                className={`block rounded-[10px] px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                  ya ? "bg-ink text-ink-signal" : "text-muted hover:bg-subtle hover:text-fg"
                }`}
              >
                {p.label}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Isi khusus satu periode. Yang tidak aktif disembunyikan (display: none), yang aktif `display: contents` supaya
 * anak langsungnya tetap ikut grid/flex induk seperti sebelum dibungkus. `sebaris` = di dalam teks (<span>).
 */
export function PanelPeriode({ id, sebaris, children }: { id: Periode; sebaris?: boolean; children: ReactNode }) {
  const kelas = usePeriode() === id ? "contents" : "hidden";
  return sebaris ? <span className={kelas}>{children}</span> : <div className={kelas}>{children}</div>;
}

/** Maskot dengan data periode yang sedang dipilih. */
export function MaskotPeriode({ data, tur }: { data: Record<Periode, DataMaskot>; tur?: { nama: string; langkah: IsiTur } }) {
  return <Maskot data={data[usePeriode()]} tur={tur} />;
}

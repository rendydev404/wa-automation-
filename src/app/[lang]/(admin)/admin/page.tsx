import { Suspense } from "react";
import Link from "next/link";
import { KerangkaKpi, KpiRingkasan } from "./kpi";
import { PILIHAN_PERIODE, bacaPeriode, type Periode } from "@/lib/kpi";

export default function HalamanRingkasan(props: PageProps<"/[lang]/admin">) {
  return (
    <div className="space-y-6 lg:space-y-8">
      <div>
        <p className="text-[11.5px] font-semibold tracking-[0.08em] text-accent uppercase">Panel admin</p>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">Ringkasan</h1>
        <p className="mt-1 max-w-2xl text-muted">Kinerja layanan: pendapatan, pelanggan, pemakaian AI, dan hal yang perlu ditindaklanjuti.</p>
      </div>
      <Suspense fallback={<KerangkaKpi />}>
        <Isi searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function Isi({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const periode = bacaPeriode((await searchParams).periode);
  return (
    <div className="space-y-4 lg:space-y-6">
      <PilihPeriode aktif={periode} />
      {/* key = periode: ganti periode menampilkan kerangka lagi, bukan angka lama. */}
      <Suspense key={periode} fallback={<KerangkaKpi />}>
        <KpiRingkasan periode={periode} />
      </Suspense>
    </div>
  );
}

/** Pemilih periode: tautan biasa (?periode=...), jadi bisa dibagikan, dan bawaannya semua waktu. */
function PilihPeriode({ aktif }: { aktif: Periode }) {
  return (
    <nav aria-label="Periode angka" className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
      <ul className="inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
        {PILIHAN_PERIODE.map((p) => {
          const ya = p.id === aktif;
          return (
            <li key={p.id}>
              <Link
                href={p.id === "semua" ? "/admin" : `/admin?periode=${p.id}`}
                scroll={false}
                aria-current={ya ? "true" : undefined}
                data-analitik={`Periode ${p.label}`}
                className={`block rounded-[10px] px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                  ya ? "bg-ink text-ink-signal" : "text-muted hover:bg-subtle hover:text-fg"
                }`}
              >
                {p.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

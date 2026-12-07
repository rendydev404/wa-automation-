import { Suspense } from "react";
import { KerangkaKpi, KpiRingkasan } from "./kpi";
import { PilihPeriode } from "./periode-klien";

export default function HalamanRingkasan() {
  return (
    <div className="space-y-6 lg:space-y-8">
      <div>
        <p className="text-[11.5px] font-semibold tracking-[0.08em] text-accent uppercase">Panel admin</p>
        <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">Ringkasan</h1>
        <p className="mt-1 max-w-2xl text-muted">Kinerja layanan: pendapatan, pelanggan, pemakaian AI, dan hal yang perlu ditindaklanjuti.</p>
      </div>
      <Suspense fallback={<KerangkaKpi />}>
        <Isi />
      </Suspense>
    </div>
  );
}

/**
 * Angka keenam periode dikirim sekaligus; pemilih periode mengganti tampilan di browser tanpa permintaan ke server
 * (periode-klien.tsx). Periode aktif dibaca dari ?periode= oleh komponen klien, jadi halaman tidak perlu membacanya.
 */
function Isi() {
  return (
    <div className="space-y-4 lg:space-y-6">
      <PilihPeriode />
      <KpiRingkasan />
    </div>
  );
}

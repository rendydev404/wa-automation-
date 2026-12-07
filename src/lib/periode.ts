/**
 * Pilihan periode angka Ringkasan admin. Dipakai server (kpi.ts) dan klien (pemilih periode yang berganti tanpa
 * permintaan ke server), jadi berkas ini tidak boleh mengimpor apa pun yang khusus server.
 */
export const PILIHAN_PERIODE = [
  { id: "semua", label: "Semua waktu" },
  { id: "7", label: "7 hari" },
  { id: "30", label: "30 hari" },
  { id: "90", label: "90 hari" },
  { id: "bulan", label: "Bulan ini" },
  { id: "tahun", label: "Tahun ini" },
] as const;
export type Periode = (typeof PILIHAN_PERIODE)[number]["id"];

export function bacaPeriode(x: unknown): Periode {
  return PILIHAN_PERIODE.some((p) => p.id === x) ? (x as Periode) : "semua";
}

/** Teks periode untuk kalimat ("30 hari", "bulan ini", "semua waktu"). */
export function labelPeriode(p: Periode): string {
  return PILIHAN_PERIODE.find((x) => x.id === p)!.label.toLowerCase();
}

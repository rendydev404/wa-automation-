import type { ReactNode } from "react";
import Link from "next/link";
import {
  ArrowRight,
  BadgeCheck,
  Bot,
  CalendarClock,
  ChevronRight,
  CircleCheck,
  Clock,
  Gauge,
  Phone,
  TrendingUp,
  Users,
  WifiOff,
} from "lucide-react";
import { Delta, KartuStat, KartuUtama, Meter, Sparkline } from "@/components/stat";
import { GrafikAktivitas } from "@/components/grafik-aktivitas";
import { angka, angkaRingkas, rupiahRingkas, tanggal, waktuSingkatWib } from "@/lib/format";
import { HARI_GRAFIK, MIN_TUNAI, PILIHAN_PERIODE, kpiAdminSemuaPeriode, labelPeriode, type KpiAdmin, type Periode } from "@/lib/kpi";
import { infoKurs } from "@/lib/kurs";
import { daftarLog } from "@/lib/pengguna";
import { requireStaf } from "@/lib/session";
import { deretHarian, persen } from "@/lib/tren";
import { infoSesi } from "@/lib/wa";
import { sekarang } from "@/lib/db";
import type { DataMaskot } from "@/components/maskot/pesan";
import { MaskotPeriode, PanelPeriode } from "./periode-klien";
import { TUR_ADMIN } from "@/components/isi-tur";
import { TurOtomatis } from "@/components/tur";
import { WaStatusProvider } from "@/components/wa-status";
import { turSelesai } from "@/lib/pengguna";

/**
 * Ringkasan panel admin sebagai dashboard KPI: empat angka kunci untuk periode pilihan (dibanding periode sama
 * panjang sebelumnya, kecuali semua waktu), jalur angka pendukung, grafik aktivitas 14 hari, daftar yang perlu
 * ditindaklanjuti, sebaran paket, dan tindakan admin terakhir.
 */

export async function KpiRingkasan() {
  const admin = await requireStaf();
  const [semua, kursI, log, tur] = await Promise.all([kpiAdminSemuaPeriode(), infoKurs(), daftarLog(6), turSelesai(admin.id)]);
  // Bagian yang tidak bergantung periode (nomor, tagihan, langganan berakhir, grafik 14 hari, per paket) sama di semua
  // periode; ambil dari "semua". Bagian yang bergantung periode dirender untuk keenam periode lalu dipilih di browser.
  const k = semua.semua;
  const kini = sekarang();
  const kurs = kursI.kurs;
  const per = Object.fromEntries(PILIHAN_PERIODE.map((p) => [p.id, angkaPeriode(semua[p.id], kurs)])) as Record<Periode, AngkaPeriode>;

  // Nomor yang sudah tertaut tetapi tidak tersambung sekarang (STARTING = sedang menyambung, dianggap wajar).
  const terputus = k.nomor.tertaut.filter((n) => !["WORKING", "STARTING"].includes(infoSesi(n.sesi).status));
  const terhubung = k.nomor.tertaut.length - terputus.length;

  const grafik = deretHarian(k.aktivitas.map((a) => a.tanggal), k.aktivitas);
  const hariIni = k.aktivitas.at(-1) ?? { masuk: 0, dibalas: 0 };
  const namaAdmin = (admin.nama || "Admin").split(/\s+/)[0];
  const dataMaskot = Object.fromEntries(
    PILIHAN_PERIODE.map(({ id }) => {
      const a = per[id];
      const kp = a.k;
      return [
        id,
        {
          jenis: "admin" as const,
          nama: namaAdmin,
          periode: a.lbl,
          banding: a.banding,
          // Hanya angka yang dipakai maskot (tanpa deret harian): data keenam periode ikut terkirim ke browser.
          pendapatan: { kini: kp.pendapatan.kini, lalu: kp.pendapatan.lalu, transaksi: kp.pendapatan.transaksi },
          berbayar: { kini: kp.berbayar.kini, lalu: kp.berbayar.lalu },
          balasan: { kini: kp.balasan.kini, lalu: kp.balasan.lalu, masuk: kp.balasan.masuk },
          hariIni: { masuk: hariIni.masuk, dibalas: hariIni.dibalas },
          biaya: a.biaya,
          laba: a.laba,
          margin: a.margin,
          menunggu: k.menunggu,
          berakhir: k.berakhir.length,
          kuotaMenipis: k.kuotaMenipis.length,
          nomor: { total: k.nomor.total, tertaut: k.nomor.tertaut.length, terputus: terputus.length },
          akunBaru: { kini: kp.akun.baruKini, lalu: kp.akun.baruLalu },
          pengguna: k.akun.pengguna,
        } satisfies DataMaskot,
      ];
    }),
  ) as unknown as Record<Periode, DataMaskot>;

  return (
    <div className="space-y-4 lg:space-y-6">
      <TurOtomatis nama="admin" langkah={TUR_ADMIN} sudah={tur.includes("admin")} />
      {/* Poller status hanya untuk maskot (koneksi, kesehatan AI, detak balasan semua nomor): satu permintaan ringan per 20 dtk. */}
      <WaStatusProvider>
        <MaskotPeriode tur={{ nama: "admin", langkah: TUR_ADMIN }} data={dataMaskot} />
      </WaStatusProvider>
      <section data-tur="admin-kpi" aria-label="Angka kunci" className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {PILIHAN_PERIODE.map(({ id }) => (
          <PanelPeriode key={id} id={id}>
            <KartuKunci a={per[id]} />
          </PanelPeriode>
        ))}
      </section>

      {/* Garis pemisah 1px = celah grid di atas latar garis, rapi di 2 maupun 4 kolom. */}
      <section data-tur="admin-pendukung" aria-label="Angka pendukung" className="card grid grid-cols-2 gap-px overflow-hidden bg-line md:grid-cols-4">
        {PILIHAN_PERIODE.map(({ id }) => {
          const { k: kp, banding, lbl } = per[id];
          return (
            <PanelPeriode key={id} id={id}>
              <Pendukung href="/admin/pengguna" ikon={<Users className="size-4" aria-hidden />} label={banding ? `Pendaftar baru · ${lbl}` : "Total pendaftar"} nilai={angka(kp.akun.baruKini)}>
                {banding && <Delta kini={kp.akun.baruKini} lalu={kp.akun.baruLalu} pembanding={PEMBANDING} />}
                <p className="mt-1">
                  Total {angka(k.akun.total)} akun · {angka(k.akun.diblokir)} diblokir
                </p>
              </Pendukung>
            </PanelPeriode>
          );
        })}
        <Pendukung
          href="/admin/pengguna"
          ikon={<Phone className="size-4" aria-hidden />}
          label="Nomor terhubung"
          nilai={
            <>
              {angka(terhubung)}
              <span className="text-[15px] font-semibold text-muted"> / {angka(k.nomor.tertaut.length)} tertaut</span>
            </>
          }
        >
          {terputus.length > 0 ? (
            <p className="flex items-center gap-1 font-medium text-danger">
              <WifiOff className="size-3.5" aria-hidden /> {angka(terputus.length)} tertaut tapi terputus
            </p>
          ) : k.nomor.tertaut.length === 0 ? (
            <p>Belum ada nomor tertaut</p>
          ) : (
            <p className="flex items-center gap-1 font-medium text-success">
              <CircleCheck className="size-3.5" aria-hidden /> Semua tersambung
            </p>
          )}
          <p className="mt-1">Total {angka(k.nomor.total)} nomor dibuat pengguna</p>
        </Pendukung>
        <Pendukung href="/admin/pengguna" ikon={<CalendarClock className="size-4" aria-hidden />} label="Langganan berakhir" nilai={angka(k.berakhir.length)}>
          <p>{k.berakhir.length ? "Belum diperpanjang" : "Tidak ada yang berakhir"}</p>
          <p className="mt-1">Dalam 7 hari ke depan · {angka(k.kuotaMenipis.length)} kuota menipis</p>
        </Pendukung>
        <Pendukung href="/admin/transaksi" ikon={<Clock className="size-4" aria-hidden />} label="Pembayaran menunggu" nilai={angka(k.menunggu.jumlah)}>
          <p>{k.menunggu.jumlah ? `Rp${angka(k.menunggu.nilai)} belum dibayar` : "Tidak ada tagihan tertunda"}</p>
          <p className="mt-1">Dibuat 7 hari terakhir</p>
        </Pendukung>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <GrafikAktivitas titik={grafik} judul={`Aktivitas semua nomor · ${HARI_GRAFIK} hari`} penuh />
        <PerluPerhatian k={k} terputus={terputus} kini={kini} />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:gap-6 xl:grid-cols-2">
        <PerPaket k={k} per={per} />
        <section className="card p-5 sm:p-6">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-bold tracking-tight">Tindakan admin terakhir</h2>
            <Link href="/admin/log" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline">
              Lihat semua <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          </div>
          {log.length === 0 ? (
            <p className="mt-4 text-[13px] text-muted">Belum ada tindakan.</p>
          ) : (
            <ol data-analitik-privat className="mt-3 divide-y divide-line">
              {log.map((l) => (
                <li key={l.id} className="flex items-baseline justify-between gap-3 py-2.5 text-[12.5px]">
                  <p className="min-w-0">
                    <span className="font-semibold">{l.admin}</span> <span className="text-muted">{l.aksi}</span>
                    {l.sasaran && <span className="font-semibold"> {l.sasaran}</span>}
                    {l.detail && <span className="block truncate text-faint">{l.detail}</span>}
                  </p>
                  <time className="shrink-0 text-[11.5px] text-faint tabular-nums">{waktuSingkatWib(l.waktu, kini)}</time>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>

      <p className="text-[11.5px] text-faint">
        {PILIHAN_PERIODE.map(({ id }) => (
          <PanelPeriode key={id} id={id} sebaris>
            {per[id].banding ? `Angka ${per[id].lbl} dibanding rentang sama panjang tepat sebelumnya` : "Angka sepanjang waktu sejak layanan berjalan"}
          </PanelPeriode>
        ))}
        , tanggal menurut WIB. Pendapatan = pembayaran lunas bernilai
        minimal Rp{angka(MIN_TUNAI)} (Midtrans, iPaymu, voucher berbayar, dan pembayaran yang dicatat admin); paket gratis dari admin, voucher gratis,
        dan transaksi tes Rp1 tidak dihitung. Pelanggan berbayar = akun dengan langganan aktif hasil pembayaran. Biaya AI dalam Rp memakai kurs Rp{angka(kurs)}/USD, sumber: {kursI.cadangan ? "perkiraan cadangan" : kursI.sumber}.
      </p>
    </div>
  );
}

/** Angka turunan satu periode (biaya AI dalam Rp, laba, margin, konversi, deret kumulatif). */
interface AngkaPeriode {
  k: KpiAdmin;
  lbl: string;
  banding: boolean;
  biaya: number;
  laba: number;
  labaLalu: number;
  margin: number | null;
  rasioBalas: number | null;
  konversi: number | null;
  pendapatanKumulatif: number[];
}

function angkaPeriode(k: KpiAdmin, kurs: number): AngkaPeriode {
  const biaya = Math.round(k.biayaAiUsd.kini * kurs);
  const biayaLalu = Math.round(k.biayaAiUsd.lalu * kurs);
  const laba = k.pendapatan.kini - biaya;
  // Pendapatan kumulatif: deret harian transaksi biasanya jarang dan bergerigi; garis kumulatif memperlihatkan laju.
  // Deret dibatasi MAKS_HARI_DERET hari: pendapatan sebelum deret dimulai jadi titik awal, supaya ujung garis = total.
  const dasar = k.pendapatan.kini - k.pendapatan.harian.reduce((a, d) => a + d.nilai, 0);
  const pendapatanKumulatif: number[] = [];
  for (const d of k.pendapatan.harian) pendapatanKumulatif.push((pendapatanKumulatif.at(-1) ?? dasar) + d.nilai);
  return {
    k,
    lbl: labelPeriode(k.periode),
    banding: k.banding,
    biaya,
    laba,
    labaLalu: k.pendapatan.lalu - biayaLalu,
    margin: persen(laba, k.pendapatan.kini),
    rasioBalas: persen(k.balasan.kini, k.balasan.masuk),
    konversi: persen(k.berbayar.kini, k.akun.pengguna),
    pendapatanKumulatif,
  };
}

const PEMBANDING = "periode sebelumnya";

/** Empat angka kunci satu periode (anak langsung grid section "Angka kunci"). */
function KartuKunci({ a }: { a: AngkaPeriode }) {
  const { k, lbl, banding, biaya, laba, labaLalu, margin, rasioBalas, konversi, pendapatanKumulatif } = a;
  return (
    <>
      <KartuUtama
        label={`Pendapatan · ${lbl}`}
        nilai={rupiahRingkas(k.pendapatan.kini)}
        delta={banding && <Delta kini={k.pendapatan.kini} lalu={k.pendapatan.lalu} format={rupiahRingkas} pembanding={PEMBANDING} gelap />}
        keterangan={[
          `Rp${angka(k.pendapatan.kini)} dari ${angka(k.pendapatan.transaksi)} pembayaran`,
          k.pendapatan.transaksiVoucher ? `termasuk ${angka(k.pendapatan.transaksiVoucher)} voucher ${rupiahRingkas(k.pendapatan.voucher)}` : "",
          k.pendapatan.simbolis ? `${angka(k.pendapatan.simbolis)} transaksi Rp1 (gratis/tes) tidak dihitung` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
        tren={pendapatanKumulatif}
      />
      <KartuStat
        label="Pelanggan berbayar"
        nilai={angka(k.berbayar.kini)}
        ikon={<BadgeCheck className="size-4" aria-hidden />}
        delta={banding && <Delta kini={k.berbayar.kini} lalu={k.berbayar.lalu} mode="selisih" pembanding="awal periode" />}
        keterangan={[
          konversi === null ? "Belum ada akun pengguna" : `${konversi}% dari ${angka(k.akun.pengguna)} akun pengguna`,
          k.berbayar.gratis ? `+${angka(k.berbayar.gratis)} paket gratis tidak dihitung` : "",
        ]
          .filter(Boolean)
          .join(" · ")}
      >
        <Sparkline nilai={k.berbayar.harian.map((d) => d.nilai)} className="h-9 w-[calc(100%-6px)]" />
      </KartuStat>
      <KartuStat
        label={`Balasan AI · ${lbl}`}
        nilai={angkaRingkas(k.balasan.kini)}
        ikon={<Bot className="size-4" aria-hidden />}
        delta={banding && <Delta kini={k.balasan.kini} lalu={k.balasan.lalu} pembanding={PEMBANDING} />}
        keterangan={rasioBalas === null ? "Belum ada pesan masuk" : `${rasioBalas}% dari ${angka(k.balasan.masuk)} pesan masuk`}
      >
        <Sparkline nilai={k.balasan.harian.map((d) => d.dibalas)} className="h-9 w-[calc(100%-6px)]" />
      </KartuStat>
      <KartuStat
        className="col-span-2 xl:col-span-1"
        label={`Laba kotor · ${lbl}`}
        nilai={<span className={laba < 0 ? "text-danger" : ""}>{rupiahRingkas(laba)}</span>}
        ikon={<TrendingUp className="size-4" aria-hidden />}
        delta={banding && <Delta kini={laba} lalu={labaLalu} format={rupiahRingkas} pembanding={PEMBANDING} />}
        keterangan={
          margin === null
            ? `Biaya AI ${rupiahRingkas(biaya)} · belum ada pendapatan`
            : `Margin ${margin}% · pendapatan dikurangi biaya AI ${rupiahRingkas(biaya)}`
        }
      >
        {margin !== null && (
          <Meter persen={margin} label={`Margin laba kotor ${lbl}`} nada={margin >= 50 ? "normal" : margin >= 20 ? "waspada" : "bahaya"} />
        )}
      </KartuStat>
    </>
  );
}

const LBLX = (l: string) => l.charAt(0).toUpperCase() + l.slice(1);

/** Satu sel di jalur angka pendukung; bisa berupa tautan ke halaman terkait. */
function Pendukung({ href, ikon, label, nilai, children }: { href?: string; ikon: ReactNode; label: string; nilai: ReactNode; children: ReactNode }) {
  const isi = (
    <>
      <p className="flex items-start gap-1.5 text-[12px] leading-snug font-medium text-muted">
        <span className="mt-px shrink-0 text-faint">{ikon}</span>
        <span className="min-w-0">{label}</span>
        {href && <ChevronRight className="ml-auto size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />}
      </p>
      <p className="mt-1.5 text-[22px] leading-none font-bold tracking-tight">{nilai}</p>
      <div className="mt-2 text-[11.5px] leading-snug text-muted">{children}</div>
    </>
  );
  const kelas = "min-w-0 bg-surface p-4 sm:p-5";
  return href ? (
    <Link href={href} data-analitik={label} className={`group ${kelas} transition-colors hover:bg-subtle`}>
      {isi}
    </Link>
  ) : (
    <div className={kelas}>{isi}</div>
  );
}

type Nada = "bahaya" | "waspada";
const WARNA_NADA: Record<Nada, string> = { bahaya: "bg-danger-soft text-danger", waspada: "bg-warning-soft text-warning" };
const LABEL_NADA: Record<Nada, string> = { bahaya: "Penting", waspada: "Perhatian" };

function Butir({ nada, ikon, judul, isi, href, children }: { nada: Nada; ikon: ReactNode; judul: ReactNode; isi: ReactNode; href: string; children?: ReactNode }) {
  return (
    <li>
      <Link href={href} data-analitik="Buka butir perhatian" className="group -mx-2 flex items-start gap-3 rounded-xl px-2 py-2.5 transition-colors hover:bg-subtle">
        <span className={`grid size-8 shrink-0 place-items-center rounded-lg ${WARNA_NADA[nada]}`}>
          {ikon}
          <span className="sr-only">{LABEL_NADA[nada]}:</span>
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold">{judul}</span>
          <span className="block text-[12px] leading-snug text-muted">{isi}</span>
          {children}
        </span>
        <ChevronRight className="mt-1.5 size-4 shrink-0 text-faint transition-transform group-hover:translate-x-0.5" aria-hidden />
      </Link>
    </li>
  );
}

function sisaWaktu(sampai: number, kini: number): string {
  const jam = (sampai - kini) / 3600;
  if (jam < 24) return jam < 1 ? "kurang dari 1 jam lagi" : `${Math.floor(jam)} jam lagi`;
  return `${Math.floor(jam / 24)} hari lagi`;
}

function PerluPerhatian({ k, terputus, kini }: { k: KpiAdmin; terputus: KpiAdmin["nomor"]["tertaut"]; kini: number }) {
  const jumlah = (terputus.length ? 1 : 0) + (k.menunggu.jumlah ? 1 : 0) + k.berakhir.length + k.kuotaMenipis.length;
  return (
    <section data-tur="admin-perhatian" aria-labelledby="judul-perhatian" className="card flex min-w-0 flex-col p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="judul-perhatian" className="text-[15px] font-bold tracking-tight">
          Perlu perhatian
        </h2>
        {jumlah > 0 && <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11.5px] font-semibold text-warning tabular-nums">{angka(jumlah)}</span>}
      </div>
      {jumlah === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center py-8 text-center">
          <span className="grid size-11 place-items-center rounded-full bg-success-soft text-success">
            <CircleCheck className="size-5" aria-hidden />
          </span>
          <p className="mt-3 text-[13.5px] font-semibold">Semua aman</p>
          <p className="mt-0.5 max-w-64 text-[12.5px] text-muted">Tidak ada nomor terputus, tagihan tertunda, langganan hampir habis, atau kuota menipis.</p>
        </div>
      ) : (
        <ul data-analitik-privat className="mt-2 space-y-0.5">
          {terputus.length > 0 && (
            <Butir
              nada="bahaya"
              ikon={<WifiOff className="size-4" aria-hidden />}
              judul={`${angka(terputus.length)} nomor WhatsApp terputus`}
              isi={`AI tidak membalas di sana: ${terputus
                .slice(0, 2)
                .map((n) => n.email)
                .join(", ")}${terputus.length > 2 ? `, +${terputus.length - 2} lainnya` : ""}`}
              href={terputus.length === 1 ? `/admin/pengguna/${terputus[0].userId}` : "/admin/pengguna"}
            />
          )}
          {k.menunggu.jumlah > 0 && (
            <Butir
              nada="waspada"
              ikon={<Clock className="size-4" aria-hidden />}
              judul={`${angka(k.menunggu.jumlah)} pembayaran menunggu`}
              isi={`Rp${angka(k.menunggu.nilai)} belum dibayar (7 hari terakhir)`}
              href="/admin/transaksi"
            />
          )}
          {k.kuotaMenipis.map((q) => {
            const p = Math.round((q.terpakai / q.kuota) * 100);
            const habis = q.terpakai >= q.kuota;
            return (
              <Butir
                key={`kuota-${q.userId}`}
                nada={habis ? "bahaya" : "waspada"}
                ikon={<Gauge className="size-4" aria-hidden />}
                judul={q.email}
                isi={`${habis ? "Kuota habis" : `Kuota ${p}% terpakai`} · ${angka(q.terpakai)}/${angka(q.kuota)} balasan ${q.paket}`}
                href={`/admin/pengguna/${q.userId}`}
              >
                <span className="mt-1.5 block">
                  <Meter persen={p} label={`Kuota balasan ${q.email} terpakai`} nada={habis ? "bahaya" : "waspada"} />
                </span>
              </Butir>
            );
          })}
          {k.berakhir.map((b) => (
            <Butir
              key={`akhir-${b.userId}`}
              nada="waspada"
              ikon={<CalendarClock className="size-4" aria-hidden />}
              judul={b.email}
              isi={`${b.paket} berakhir ${tanggal(b.sampai)} · ${sisaWaktu(b.sampai, kini)}`}
              href={`/admin/pengguna/${b.userId}`}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

/** Batang horizontal satu rona (besaran, bukan identitas): panjang = jumlah pelanggan aktif per paket. */
function PerPaket({ k, per }: { k: KpiAdmin; per: Record<Periode, AngkaPeriode> }) {
  const maks = Math.max(1, ...k.berbayar.perPaket.map((p) => p.jumlah));
  const gratis = Math.max(0, k.akun.pengguna - k.berbayar.kini);
  const konversi = persen(k.berbayar.kini, k.akun.pengguna);
  return (
    <section data-tur="admin-paket" aria-labelledby="judul-paket" className="card flex flex-col p-5 sm:p-6">
      <div className="flex items-center justify-between gap-3">
        <h2 id="judul-paket" className="text-[15px] font-bold tracking-tight">
          Pelanggan aktif per paket
        </h2>
        <Link href="/admin/paket" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-accent hover:underline">
          Paket & harga <ArrowRight className="size-3.5" aria-hidden />
        </Link>
      </div>
      <p className="hint mt-0.5">
        {angka(k.berbayar.kini)} berbayar · {angka(gratis)} masih Gratis
      </p>
      {k.berbayar.perPaket.length === 0 ? (
        <p className="mt-5 text-[13px] text-muted">Belum ada pelanggan berbayar. Paket bisa diberikan manual dari halaman Pengguna.</p>
      ) : (
        <ul className="mt-4 space-y-3">
          {k.berbayar.perPaket.map((p) => {
            const bagian = persen(p.jumlah, k.berbayar.kini) ?? 0;
            return (
              <li key={p.nama} title={`${p.nama}: ${angka(p.jumlah)} pelanggan (${bagian}% dari berbayar)`}>
                <div className="flex items-baseline justify-between gap-3 text-[12.5px]">
                  <span className="truncate font-medium">{p.nama}</span>
                  <span className="shrink-0 tabular-nums">
                    <span className="font-bold">{angka(p.jumlah)}</span> <span className="text-muted">· {bagian}%</span>
                  </span>
                </div>
                <div className="mt-1.5 h-2 rounded-full bg-subtle">
                  <div className="h-full rounded-full bg-accent" style={{ width: `${Math.max(2, (p.jumlah / maks) * 100)}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      )}
      <dl className="mt-auto grid grid-cols-2 gap-3 pt-5">
        <div className="rounded-xl bg-subtle px-3.5 py-3">
          <dt className="text-[11.5px] font-medium text-muted">Konversi ke berbayar</dt>
          <dd className="mt-1 text-[18px] leading-none font-bold">{konversi === null ? "–" : `${konversi}%`}</dd>
          <dd className="mt-1 text-[11.5px] text-muted">dari semua akun pengguna</dd>
        </div>
        <div className="rounded-xl bg-subtle px-3.5 py-3">
          <dt className="text-[11.5px] font-medium text-muted">Pendapatan per pelanggan</dt>
          {PILIHAN_PERIODE.map(({ id }) => (
            <PanelPeriode key={id} id={id}>
              <dd className="mt-1 text-[18px] leading-none font-bold">
                {k.berbayar.kini ? rupiahRingkas(Math.round(per[id].k.pendapatan.kini / k.berbayar.kini)) : "–"}
              </dd>
              <dd className="mt-1 text-[11.5px] text-muted">{LBLX(per[id].lbl)}</dd>
            </PanelPeriode>
          ))}
        </div>
      </dl>
    </section>
  );
}

export function KerangkaKpi() {
  return (
    <div aria-hidden className="space-y-4 lg:space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <div className="col-span-2 h-44 animate-denyut rounded-2xl bg-ink/90 xl:col-span-1" />
        <div className="card h-44 animate-denyut" />
        <div className="card h-44 animate-denyut" />
        <div className="card col-span-2 h-44 animate-denyut xl:col-span-1" />
      </div>
      <div className="card h-32 animate-denyut" />
      <div className="grid grid-cols-1 gap-4 lg:gap-6 xl:grid-cols-[minmax(0,1fr)_380px]">
        <div className="card h-80 animate-denyut" />
        <div className="card h-80 animate-denyut" />
      </div>
    </div>
  );
}

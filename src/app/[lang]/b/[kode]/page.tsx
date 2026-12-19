import { type ReactNode, Suspense } from "react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { connection } from "next/server";
import { ArrowRight, Check, CheckCircle2, CircleAlert } from "lucide-react";
import Link from "@/components/link";
import { Logo } from "@/components/logo";
import { teksHalaman } from "@/lib/bahasa-halaman";
import { sekarang } from "@/lib/db";
import { angka, jamWib, tanggal, uang } from "@/lib/format";
import { penyediaKanal } from "@/lib/gateway";
import { labelGateway } from "@/lib/gateway-def";
import { type KanalBayar, labelKanal } from "@/lib/harga";
import { sudahPernahBayar } from "@/lib/jaminan";
import { catatJejak } from "@/lib/jejak-akun";
import { langgananAktif, paketById, statusTagihan, tagihanTerakhirPaket } from "@/lib/langganan";
import { MEREK, PERUSAHAAN } from "@/lib/merek";
import { pembeliTautan, samarkanEmail } from "@/lib/tautan-bayar";
import { PilihMetode } from "../../(app)/langganan/bayar/[paket]/pilih-metode";
import { dataBayar } from "../../(app)/langganan/tagihan/[order]/data-bayar";
import { InstruksiBayar } from "../../(app)/langganan/tagihan/[order]/instruksi";
import { LangkahBayar } from "../../(app)/langganan/tagihan/[order]/langkah";

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await teksHalaman();
  // Kode di alamat ini milik satu akun: tidak diindeks dan tidak ikut terkirim ke situs lain.
  return { title: `${t("Pembayaran", "Payment")} · ${MEREK}`, robots: { index: false, follow: false }, referrer: "no-referrer" };
}

/** Tautan bayar dari follow-up WhatsApp/email: bayar tanpa login, paket aktif otomatis di akun pemilik kode (tautan-bayar.ts). */
export default function HalamanTautanBayar(props: PageProps<"/[lang]/b/[kode]">) {
  return (
    <main className="mx-auto min-h-svh w-full max-w-xl px-4 py-6 sm:py-10">
      <div className="mb-6 flex justify-center">
        <Logo ukuran="md" />
      </div>
      <Suspense fallback={<div aria-hidden className="card h-[34rem] animate-denyut" />}>
        <Isi params={props.params} searchParams={props.searchParams} />
      </Suspense>
      <p className="mt-5 text-center text-[12px] text-muted">{PERUSAHAAN}</p>
    </main>
  );
}

function Kartu({ ikon, nada, judul, isi, children }: { ikon: ReactNode; nada: string; judul: string; isi: string; children?: ReactNode }) {
  return (
    <section className="card p-6 text-center sm:p-8">
      <span className={`mx-auto grid size-14 place-items-center rounded-full ${nada}`}>{ikon}</span>
      <h1 className="mt-4 text-2xl font-bold tracking-tight text-balance">{judul}</h1>
      <p className="mt-1.5 text-[14px] text-muted text-pretty">{isi}</p>
      {children}
    </section>
  );
}

async function Isi({ params, searchParams }: { params: Promise<{ kode: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection(); // isinya selalu menurut status tagihan saat dibuka
  const [{ kode }, sp, { b, t }, kepala] = await Promise.all([params, searchParams, teksHalaman(), headers()]);
  const p = await pembeliTautan(kode);
  const keLangganan = (teks: string) => (
    <Link href="/langganan" className="btn btn-primary mt-6">
      {teks} <ArrowRight className="size-4" aria-hidden />
    </Link>
  );
  if (!p)
    return (
      <Kartu
        ikon={<CircleAlert className="size-7" aria-hidden />}
        nada="bg-warning-soft text-warning"
        judul={t("Tautan ini sudah tidak berlaku", "This link is no longer valid")}
        isi={t("Masuk ke akun Anda untuk melanjutkan pembayaran.", "Sign in to your account to continue your payment.")}
      >
        {keLangganan(t("Masuk dan bayar", "Sign in and pay"))}
      </Kartu>
    );
  const [paket, akhir] = await Promise.all([paketById(p.paketId), tagihanTerakhirPaket(p.userId, p.paketId)]);
  // Pratinjau tautan oleh WhatsApp / bot bukan orang yang membuka.
  if (!/whatsapp|facebookexternalhit|bot|crawler|preview/i.test(kepala.get("user-agent") ?? "")) void catatJejak(p.userId, "buka_tautan", paket?.nama ?? null, 1800);

  let tagihan = akhir;
  const kini = sekarang();
  if (tagihan?.status === "menunggu" && tagihan.kedaluwarsa !== null && tagihan.kedaluwarsa <= kini) {
    const s = await statusTagihan(p.userId, tagihan.order_id);
    tagihan = { ...tagihan, status: s && s !== "menunggu" ? s : "kedaluwarsa" };
  }
  // Hanya pembayaran sejak tautan ini dibuat: tautan perpanjangan tidak menampilkan pembayaran bulan lalu.
  if (tagihan?.status === "lunas" && (tagihan.dibayar ?? 0) >= p.dibuat) {
    const aktif = await langgananAktif(p.userId);
    return (
      <Kartu
        ikon={<CheckCircle2 className="size-8" aria-hidden />}
        nada="bg-success-soft text-success"
        judul={t("Pembayaran berhasil", "Payment successful")}
        isi={t(
          `Paket ${tagihan.nama_paket} sudah aktif${aktif ? ` sampai ${tanggal(aktif.sampai)}` : ""} di akun ${samarkanEmail(p.user.email)}.`,
          `The ${tagihan.nama_paket} plan is active${aktif ? ` until ${tanggal(aktif.sampai, b)}` : ""} on ${samarkanEmail(p.user.email)}.`,
        )}
      >
        <Link href="/dashboard" className="btn btn-primary mt-6">
          {t("Buka dasbor", "Open dashboard")} <ArrowRight className="size-4" aria-hidden />
        </Link>
      </Kartu>
    );
  }
  if (!paket || !paket.aktif || paket.harga < 1)
    return (
      <Kartu
        ikon={<CircleAlert className="size-7" aria-hidden />}
        nada="bg-warning-soft text-warning"
        judul={t("Paket ini sudah tidak dijual", "This plan is no longer offered")}
        isi={t("Masuk ke akun Anda untuk memilih paket lain.", "Sign in to your account to choose another plan.")}
      >
        {keLangganan(t("Pilih paket", "Choose a plan"))}
      </Kartu>
    );

  if (tagihan?.status === "menunggu" && tagihan.kanal && tagihan.bayar && !sp.ganti) {
    const kanal = tagihan.kanal;
    return (
      <InstruksiBayar
        kode={kode}
        orderId={tagihan.order_id}
        kanal={kanal}
        labelKanal={`${labelKanal(kanal, b, tagihan.gateway)} · ${t(`Paket ${tagihan.nama_paket}`, `${tagihan.nama_paket} plan`)}`}
        namaAplikasi={kanal === "gopay" ? "GoPay" : kanal === "shopeepay" ? "ShopeePay" : kanal === "dana" ? "DANA" : undefined}
        jumlah={tagihan.jumlah}
        sisaAwal={tagihan.kedaluwarsa === null ? null : Math.max(0, tagihan.kedaluwarsa - kini)}
        batas={tagihan.kedaluwarsa === null ? null : `${tanggal(tagihan.kedaluwarsa, b)}, ${jamWib(tagihan.kedaluwarsa, b)} WIB`}
        bayar={await dataBayar(tagihan.bayar)}
        gantiHref={`/b/${kode}?ganti=1`}
        langkah={<LangkahBayar kanal={kanal} kode={tagihan.bayar.biller} penyedia={labelGateway(tagihan.gateway)} b={b} />}
      />
    );
  }

  const [penyedia, pernah] = await Promise.all([penyediaKanal(), sudahPernahBayar(p.userId)]);
  const kanal = Object.keys(penyedia) as KanalBayar[];
  return (
    <section className="card p-5 sm:p-6">
      <h1 className="text-[20px] font-bold tracking-tight">{t(`Aktifkan paket ${paket.nama}`, `Activate the ${paket.nama} plan`)}</h1>
      <p className="mt-0.5 text-[13.5px] text-muted">
        {t("Untuk akun", "For account")} <span className="font-semibold text-fg">{samarkanEmail(p.user.email)}</span>
      </p>
      <div className="mt-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3 rounded-xl bg-subtle px-4 py-3.5">
        <ul className="space-y-1 text-[13px]">
          {[
            t(`${angka(paket.kuota_balasan)} balasan AI`, `${angka(paket.kuota_balasan, b)} AI replies`),
            t(`${angka(paket.kuota_nomor)} nomor WhatsApp`, `${angka(paket.kuota_nomor, b)} WhatsApp numbers`),
            t(`Aktif ${paket.durasi_hari} hari`, `Active for ${paket.durasi_hari} days`),
          ].map((x) => (
            <li key={x} className="flex items-center gap-2">
              <Check className="size-4 shrink-0 text-accent" aria-hidden /> {x}
            </li>
          ))}
        </ul>
        <p className="text-2xl font-extrabold tracking-tight tabular-nums">{uang(paket.harga)}</p>
      </div>
      <div className="mt-6">
        <PilihMetode paketId={paket.id} harga={paket.harga} kanal={kanal} penyedia={penyedia} jaminan={!pernah} kode={kode} tanyaTelepon={!p.user.telepon} />
      </div>
    </section>
  );
}

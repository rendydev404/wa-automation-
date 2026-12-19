import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { ChevronRight, CircleAlert, CircleCheck, ExternalLink } from "lucide-react";
import { INFO_KEADAAN, KEADAAN_CRM } from "@/lib/crm-def";
import { type TemplatTersimpan, petaTemplat, statusAiCrm, statusCrmWa } from "@/lib/crm-wa";
import { statusOtomatis } from "@/lib/crm-wa-otomatis";
import { FOOTER_TEMPLAT, INFO_FOLLOWUP, KODE_FOLLOWUP, KODE_TEMPLAT, PERKIRAAN_TEMPLAT, TEMPLAT_CRM, TEMPLAT_FOLLOWUP, type TemplatDasar, potongTemplat } from "@/lib/crm-wa-def";
import { formatNomor, tanggal } from "@/lib/format";
import { requireStaf } from "@/lib/session";
import { KepalaCrm } from "../kepala-crm";
import { FormSambung, TombolPutus, TombolTemplat } from "./form-resmi";
import { KartuOtomatis, PilihBalasan } from "./kartu-otomatis";

export const metadata: Metadata = { title: "WhatsApp resmi CRM" };

export default function HalamanResmi() {
  return (
    <div className="space-y-6">
      <KepalaCrm aktif="resmi">Nomor WhatsApp resmi yang menyapa pemilik akun otomatis. Setelah dibalas, chat dilanjutkan ChatGerCep.</KepalaCrm>
      <Suspense fallback={<div aria-hidden className="card h-[420px] animate-denyut" />}>
        <Isi />
      </Suspense>
    </div>
  );
}

const STATUS: Record<string, { teks: string; kelas: string }> = {
  APPROVED: { teks: "Disetujui", kelas: "bg-success-soft text-success" },
  REJECTED: { teks: "Ditolak", kelas: "bg-danger-soft text-danger" },
  PENDING: { teks: "Menunggu Meta", kelas: "bg-warning-soft text-warning" },
  DRAFT: { teks: "Draf", kelas: "bg-subtle text-muted" },
};

async function Isi() {
  await requireStaf();
  const [s, peta] = await Promise.all([statusCrmWa(), petaTemplat()]);
  if (!s)
    return (
      <section className="card grid gap-6 p-5 sm:p-6 lg:grid-cols-2 lg:gap-10">
        <div>
          <h2 className="text-[17px] font-semibold tracking-tight">Sambungkan SendWia</h2>
          <p className="mt-1 text-[13px] text-muted">Cukup tempel API key. Nomor dan webhook dipasang otomatis.</p>
          <FormSambung />
        </div>
        <div className="text-[13px] lg:border-l lg:border-line lg:pl-10">
          <h3 className="font-semibold">Siapkan dulu di SendWia</h3>
          <ol className="mt-2 list-decimal space-y-2 pl-5 text-muted">
            <li>
              Tambah device, pilih <b className="font-semibold text-fg">Official</b>, lalu <b className="font-semibold text-fg">Sistem TopUp</b>. Jangan Pembayaran Mandiri, karena butuh kartu di Meta.
            </li>
            <li>Pakai nomor baru, jangan nomor CS atau GercepBot.</li>
            <li>Selesaikan verifikasi bisnis Meta dan isi saldo.</li>
            <li>Buka Developer, API Keys, lalu buat key untuk nomor itu.</li>
          </ol>
        </div>
      </section>
    );

  const [oto, ai] = await Promise.all([statusOtomatis(), statusAiCrm()]);
  const belum = KODE_TEMPLAT.filter((k) => !peta[k] || ["REJECTED", "DRAFT"].includes(peta[k].status.toUpperCase())).length;
  return (
    <>
      <section className="card p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0">
            <p className={`flex items-center gap-1.5 text-[13px] font-semibold ${s.terhubung ? "text-success" : "text-warning"}`}>
              {s.terhubung ? <CircleCheck className="size-4" aria-hidden /> : <CircleAlert className="size-4" aria-hidden />}
              {s.terhubung === null ? "SendWia tidak menjawab" : s.terhubung ? "Tersambung" : "Nomor terputus di SendWia"}
            </p>
            <h2 className="mt-1 text-[18px] font-bold tracking-tight">{s.nama}</h2>
            <p className="text-[13px] text-muted tabular-nums">{s.nomor ? formatNomor(s.nomor) : "Nomor tidak diketahui"}</p>
          </div>
          <TombolPutus />
        </div>
        <dl className="mt-5 grid gap-4 border-t border-line pt-4 text-[13px] sm:grid-cols-3">
          <div>
            <dt className="text-muted">Saldo SendWia</dt>
            <dd className="mt-0.5 text-[18px] font-bold tabular-nums">{s.saldo === null ? "Tidak terbaca" : `Rp${Math.floor(s.saldo).toLocaleString("id-ID")}`}</dd>
          </div>
          <div>
            <dt className="text-muted">API key</dt>
            <dd className="mt-0.5 font-semibold tabular-nums">
              {s.key}
              {s.uji && <span className="ml-2 rounded-full bg-warning-soft px-2 py-0.5 text-[11px] text-warning">Mode uji, tidak benar-benar mengirim</span>}
            </dd>
          </div>
          <div>
            <dt className="text-muted">Disambungkan</dt>
            <dd className="mt-0.5 font-semibold">{tanggal(s.sejak)}</dd>
          </div>
        </dl>
        {ai && (
          <div className="mt-4 border-t border-line pt-4">
            <PilihBalasan otak={ai.otak} pindah={ai.pindah} />
          </div>
        )}
      </section>

      <KartuOtomatis key={oto.rem?.pada ?? 0} awal={oto.setelan} menunggu={oto.menunggu} hari={oto.hari} rem={oto.rem?.alasan ?? null} tahan={oto.tahan} perkiraan={PERKIRAAN_TEMPLAT} />

      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-line p-5 sm:px-6">
          <div className="max-w-xl min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight">Template pesan</h2>
            <p className="mt-0.5 text-[13px] text-muted">Template dipilih dari keadaan akun. Bagian <span className="rounded bg-accent-soft px-1 font-medium text-accent">berwarna</span> diisi dari data tiap akun saat dikirim. Meta harus menyetujui
              templatenya dulu, dan bisa mengubah kategorinya.
            </p>
          </div>
          <TombolTemplat belum={belum} />
        </div>
        <ul className="divide-y divide-line">
          {KEADAAN_CRM.map((k) => (
            <BarisTemplat key={k} judul={INFO_KEADAAN[k].label} t={TEMPLAT_CRM[k]} ada={peta[k]} />
          ))}
        </ul>
        <div className="border-y border-line bg-subtle/50 px-5 py-3.5 sm:px-6">
          <h3 className="text-[14px] font-semibold">Follow-up</h3>
          <p className="mt-0.5 text-[12.5px] text-muted">
            Dikirim menu{" "}
            <Link href="/admin/followup" className="font-semibold text-accent hover:underline">
              Follow-up WA
            </Link>
            . Batas, anggaran, dan jeda per hari dihitung bersama sapaan di atas.
          </p>
        </div>
        <ul className="divide-y divide-line">
          {KODE_FOLLOWUP.map((k) => (
            <BarisTemplat key={k} judul={INFO_FOLLOWUP[k]} t={TEMPLAT_FOLLOWUP[k]} ada={peta[k]} />
          ))}
        </ul>
      </section>
    </>
  );
}

function BarisTemplat({ judul, t, ada }: { judul: string; t: TemplatDasar; ada: TemplatTersimpan | undefined }) {
  const st = ada ? (STATUS[ada.status.toUpperCase()] ?? { teks: ada.status, kelas: "bg-subtle text-muted" }) : { teks: "Belum diajukan", kelas: "bg-subtle text-muted" };
  return (
      <li className="grid gap-2 px-5 py-4 sm:px-6 lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-6">
        <div>
          <p className="text-[14px] font-semibold">{judul}</p>
          <p className="mt-1.5 flex flex-wrap items-center gap-2 text-[12px]">
            <span className={`rounded-full px-2 py-0.5 font-semibold ${st.kelas}`}>{st.teks}</span>
            <span className="text-muted">{(ada?.kategori ?? t.kategori) === "UTILITY" ? "Utility" : "Marketing"}</span>
          </p>
        </div>
        <div className="min-w-0 text-[13px]">
          <p className="leading-relaxed whitespace-pre-line text-fg">
            {potongTemplat(t).map((p, i) =>
              p.label ? (
                <span key={i} title={p.label} className="rounded bg-accent-soft box-decoration-clone px-1 py-0.5 font-medium text-accent">
                  {p.teks}
                </span>
              ) : (
                p.teks
              ),
            )}
          </p>
          <p className="mt-1.5 text-[12px] text-muted">{FOOTER_TEMPLAT}</p>
          {t.tombol && (
            <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 font-semibold text-accent">
                <ExternalLink className="size-3.5" aria-hidden /> {t.tombol}
              </span>
              <span className="text-[12px] text-muted">Membuka halaman bayar akun itu, tanpa login.</span>
            </p>
          )}
          <details className="group mt-2.5 text-[12.5px]">
            <summary className="flex w-fit cursor-pointer list-none items-center gap-1 font-semibold text-muted hover:text-fg [&::-webkit-details-marker]:hidden">
              Contoh isi yang bisa muncul
              <ChevronRight className="size-3.5 transition-transform group-open:rotate-90" aria-hidden />
            </summary>
            <dl className="mt-2 grid gap-x-4 gap-y-1.5 sm:grid-cols-[150px_minmax(0,1fr)]">
              {t.variabel.map((v) => (
                <div key={v.label} className="contents">
                  <dt className="text-muted">{v.label}</dt>
                  <dd className="mb-1.5 text-fg sm:mb-0">
                    {v.contoh.map((c) => (
                      <span key={c} className="block">
                        {c}
                      </span>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </details>
          {ada?.alasan && <p className="mt-2 text-[12.5px] text-danger">Alasan Meta: {ada.alasan}</p>}
        </div>
      </li>
  );
}

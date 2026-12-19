import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import LinkNiat from "@/components/link-niat";
import { ChevronRight, ShieldCheck, TriangleAlert, Wifi, WifiOff } from "lucide-react";
import { formatNomor, tanggal, waktuSingkatWib } from "@/lib/format";
import { type KeadaanCrm, INFO_KEADAAN, JEDA_HUBUNGI_HARI, KEADAAN_CRM, LABEL_SUMBER, chatPertama, keadaanSah, statusTombol } from "@/lib/crm-def";
import { resmiTersambung } from "@/lib/crm-wa";
import { TEMPLAT_CRM, isiTemplat } from "@/lib/crm-wa-def";
import { sapaanAkun, setelanOtomatis } from "@/lib/crm-wa-otomatis";
import { batasPertama, daftarCrm, hitungCrm, pertamaHariIni } from "@/lib/crm";
import { sekarang } from "@/lib/db";
import { JEJAK, type JenisJejak, jejakTerakhir } from "@/lib/jejak-akun";
import { requireStaf } from "@/lib/session";
import { KepalaCrm } from "./kepala-crm";
import { StatusSapaan } from "./status-sapaan";
import { FormBatas, TombolChat } from "./tombol-chat";

export const metadata: Metadata = { title: "CRM" };

const WARNA: Record<(typeof INFO_KEADAAN)[KeadaanCrm]["nada"], string> = {
  bahaya: "bg-danger-soft text-danger",
  waspada: "bg-warning-soft text-warning",
  info: "bg-accent-soft text-accent",
  sukses: "bg-success-soft text-success",
  netral: "bg-subtle text-muted",
};

export default function HalamanCrm(props: PageProps<"/[lang]/admin/crm">) {
  return (
    <div className="space-y-6 lg:space-y-8">
      <KepalaCrm aktif="akun">
        Daftar pemilik akun menurut keadaannya. Sapaan otomatis lewat nomor WhatsApp resmi diatur di tab WhatsApp resmi. Tombol <b className="font-semibold text-fg">Chat</b> membuka WhatsApp
        Anda sendiri untuk menghubungi manual.
      </KepalaCrm>
      <Suspense fallback={<div aria-hidden className="card h-[560px] animate-denyut" />}>
        <DaftarCrm searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}

async function DaftarCrm({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const admin = await requireStaf();
  const sp = await searchParams;
  const cari = typeof sp.q === "string" ? sp.q : "";
  const keadaan: KeadaanCrm | "" = keadaanSah(sp.k) ? sp.k : "";
  const kursor = typeof sp.sebelum === "string" ? sp.sebelum.slice(0, 16) : undefined;
  const [{ daftar, berikut }, jumlah, batas, hariIni, resmi, oto] = await Promise.all([
    daftarCrm({ keadaan, cari, kursor }),
    hitungCrm({ cari }),
    batasPertama(),
    pertamaHariIni(admin.id),
    resmiTersambung(),
    setelanOtomatis(),
  ]);
  const ids = daftar.map((u) => u.id);
  const [sapaan, jejak] = await Promise.all([sapaanAkun(ids), jejakTerakhir(ids)]);
  const otomatis = resmi && oto.aktif;
  const kini = sekarang();
  const sisa = Math.max(0, batas - hariIni);
  const persen = batas > 0 ? Math.min(100, Math.round((hariIni / batas) * 100)) : 100;
  const tautan = (ubah: Record<string, string | undefined>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ q: cari || undefined, k: keadaan || undefined, ...ubah })) if (v) q.set(k, v);
    const s = q.toString();
    return s ? `/admin/crm?${s}` : "/admin/crm";
  };
  const tab: { nilai: KeadaanCrm | ""; label: string; n: number }[] = [
    { nilai: "", label: "Semua", n: jumlah.semua },
    ...KEADAAN_CRM.map((k) => ({ nilai: k, label: INFO_KEADAAN[k].label, n: jumlah[k] })),
  ];

  return (
    <>
    <section aria-label="Pengaman chat" className={`card p-4 sm:p-5 ${sisa === 0 ? "border-warning/50" : ""}`}>
      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-2 text-[14px] font-semibold">
            {sisa === 0 ? <TriangleAlert className="size-4 text-warning" aria-hidden /> : <ShieldCheck className="size-4 text-success" aria-hidden />}
            Chat pertama hari ini: <span className="tabular-nums">{hariIni.toLocaleString("id-ID")} / {batas.toLocaleString("id-ID")}</span>
          </p>
          <div className="mt-2 h-2 max-w-md overflow-hidden rounded-full bg-subtle" aria-hidden>
            <div className={`h-full rounded-full ${sisa === 0 ? "bg-warning" : persen >= 75 ? "bg-warning" : "bg-success"}`} style={{ width: `${persen}%` }} />
          </div>
          <p className="mt-2 max-w-2xl text-[12.5px] text-muted">
            {sisa === 0
              ? "Batas hari ini tercapai: nomor yang belum pernah chat CS dikunci sampai besok. Yang pernah chat CS tetap bisa dihubungi."
              : `Sisa ${sisa.toLocaleString("id-ID")} chat ke nomor yang belum pernah chat CS kita.`}{" "}
            Akun yang baru dihubungi dikunci {JEDA_HUBUNGI_HARI} hari. Kirim dari nomor admin sendiri, <b className="font-semibold text-fg">jangan dari nomor CS/GercepBot</b>.
          </p>
        </div>
        <FormBatas batas={batas} />
      </div>
    </section>
    <section className="card min-w-0 overflow-hidden">
      <div className="space-y-3 border-b border-line p-4 sm:p-5">
        <form action="/admin/crm" className="flex w-full gap-2 sm:max-w-md">
          {keadaan && <input type="hidden" name="k" value={keadaan} />}
          <label htmlFor="cari-crm" className="sr-only">
            Cari pengguna
          </label>
          <input id="cari-crm" name="q" defaultValue={cari} placeholder="Cari nama, email, atau nomor WA…" className="field" />
          <button type="submit" className="btn btn-ghost min-h-[2.75rem] border border-line">
            Cari
          </button>
        </form>
        <nav aria-label="Saring keadaan" className="flex max-w-full gap-1 overflow-x-auto rounded-xl bg-subtle p-1">
          {tab.map((t) => (
            <Link
              key={t.nilai || "semua"}
              prefetch={false}
              data-analitik={`Saring CRM: ${t.label}`}
              href={tautan({ k: t.nilai || undefined })}
              aria-current={keadaan === t.nilai ? "page" : undefined}
              title={t.nilai ? INFO_KEADAAN[t.nilai].keterangan : undefined}
              className={`inline-flex min-h-9 shrink-0 items-center rounded-lg px-3 py-1.5 text-[12.5px] font-semibold transition-colors ${keadaan === t.nilai ? "bg-surface text-fg shadow-card" : "text-muted hover:text-fg"}`}
            >
              {t.label}
              <span className={`ml-1.5 tabular-nums ${keadaan === t.nilai ? "text-accent" : "text-faint"}`}>{t.n.toLocaleString("id-ID")}</span>
            </Link>
          ))}
        </nav>
        {keadaan && <p className="text-[12.5px] text-muted">{INFO_KEADAAN[keadaan].keterangan}</p>}
      </div>

      <ul data-analitik-privat className="divide-y divide-line">
        {daftar.map((u) => {
          const info = INFO_KEADAAN[u.keadaan];
          const sapa = sapaan.get(u.id);
          const akhir = jejak.get(u.id);
          const tombol = statusTombol(u, kini, sisa);
          // Yang ditampilkan = yang benar-benar dikirim: template untuk keadaan yang disapa otomatis, selain itu pesan wa.me.
          const pakaiTemplat = otomatis && oto.keadaan.includes(u.keadaan);
          const t = TEMPLAT_CRM[u.keadaan];
          const pesan = pakaiTemplat ? isiTemplat(t, t.nilai(u, kini)) : u.pesan;
          return (
            <li key={u.id} className="grid gap-3 px-4 py-4 sm:px-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.9fr)_minmax(0,1.6fr)_auto] lg:items-start lg:gap-5">
              {/* Akun + keadaan */}
              <div className="flex min-w-0 items-start gap-3">
                <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-[13px] font-bold text-ink-signal uppercase">{(u.nama || u.email).charAt(0)}</span>
                <span className="min-w-0 flex-1">
                  <LinkNiat href={`/admin/pengguna/${u.id}`} data-analitik="CRM: buka pengguna" className="block truncate text-[14px] font-semibold hover:underline">
                    {u.nama || "(tanpa nama)"}
                  </LinkNiat>
                  <span className="block truncate text-[12.5px] text-muted">{u.email}</span>
                  <span className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11.5px]">
                    <span className={`rounded-full px-2 py-0.5 font-semibold ${WARNA[info.nada]}`}>{info.label}</span>
                    {u.paket && <span className="rounded-full bg-subtle px-2 py-0.5 font-medium text-muted">{u.paket}</span>}
                    {u.sampai && (
                      <span className="text-faint">
                        {u.keadaan === "paket_habis" ? "berakhir" : "s.d."} {tanggal(u.sampai)}
                      </span>
                    )}
                  </span>
                  {akhir && (
                    <span className="mt-1.5 block text-[11.5px] text-muted">
                      {JEJAK[akhir.jenis as JenisJejak]}
                      {akhir.detail ? ` (${akhir.detail})` : ""}, {waktuSingkatWib(akhir.pada)}
                    </span>
                  )}
                </span>
              </div>

              {/* Nomor */}
              <div className="min-w-0 pl-[52px] text-[12.5px] lg:pl-0">
                {u.telepon ? (
                  <>
                    <span className="block font-semibold text-fg tabular-nums">{formatNomor(u.telepon)}</span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5">
                      {chatPertama(u.sumber) ? (
                        <span className="rounded-full bg-warning-soft px-2 py-0.5 text-[11px] font-semibold text-warning" title="Nomor ini belum pernah chat CS kita: pesan pertama paling berisiko dilaporkan.">
                          Chat pertama
                        </span>
                      ) : (
                        <span className="rounded-full bg-success-soft px-2 py-0.5 text-[11px] font-semibold text-success" title="Sudah ada riwayat chat dengan CS kita: paling aman dihubungi.">
                          Aman
                        </span>
                      )}
                      <span className="text-muted">{u.sumber ? LABEL_SUMBER[u.sumber] : ""}</span>
                    </span>
                  </>
                ) : (
                  <span className="block text-faint">Belum ada nomor</span>
                )}
                {u.terhubung !== null && (
                  <span className={`mt-1 inline-flex items-center gap-1 text-[11.5px] font-medium ${u.terhubung ? "text-success" : "text-warning"}`}>
                    {u.terhubung ? <Wifi className="size-3.5" aria-hidden /> : <WifiOff className="size-3.5" aria-hidden />}
                    Bot WA {u.terhubung ? "terhubung" : "terputus"}
                  </span>
                )}
                {u.sumber === "bot" && <span className="mt-1 block text-[11px] text-faint">AI di nomor ini bisa ikut membalas.</span>}
              </div>

              {/* Pratinjau pesan */}
              <details className="group min-w-0 rounded-xl border border-line bg-subtle/40 px-3 py-2 text-[12.5px] lg:ml-0 ml-[52px]">
                <summary className="flex cursor-pointer list-none items-start gap-2 [&::-webkit-details-marker]:hidden">
                  <span className="min-w-0 flex-1 text-muted group-open:hidden line-clamp-2">{pesan.replace(/\n+/g, " ")}</span>
                  <span className="min-w-0 flex-1 font-semibold text-fg hidden group-open:block">{pakaiTemplat ? "Template sapaan otomatis" : "Pesan yang akan terisi"}</span>
                  <ChevronRight className="mt-0.5 size-3.5 shrink-0 text-faint transition-transform group-open:rotate-90" aria-hidden />
                </summary>
                <p className="mt-2 whitespace-pre-line text-fg">{pesan}</p>
              </details>

              {/* Aksi */}
              <div className="flex items-center gap-2 pl-[52px] lg:w-[150px] lg:flex-col lg:items-stretch lg:pl-0">
                <div className="w-36 shrink-0 space-y-1.5 lg:w-auto">
                  <StatusSapaan s={sapa} menunggu={otomatis && oto.keadaan.includes(u.keadaan) && statusTombol(u, kini, 1) === "boleh"} kini={kini} />
                  {(!sapa || tombol === "boleh") && <TombolChat
                    tenang={otomatis}
                    id={u.id}
                    keadaan={u.keadaan}
                    url={u.urlWa}
                    status={tombol}
                    bukaLagi={u.hubungiPada ? tanggal(u.hubungiPada + JEDA_HUBUNGI_HARI * 86400) : undefined}
                  />}
                </div>
                <span className="min-w-0 flex-1 text-[11px] leading-tight text-faint lg:flex-none lg:text-center">
                  {u.hubungiPada ? `Dihubungi ${waktuSingkatWib(u.hubungiPada)} · ${u.hubungiOleh?.split(/\s+/)[0] || "otomatis"}` : "Belum dihubungi"}
                </span>
              </div>
            </li>
          );
        })}
        {daftar.length === 0 && <li className="px-4 py-12 text-center text-muted">Tidak ada pengguna di keadaan ini.</li>}
      </ul>

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line p-4">
        <p className="text-[12.5px] text-muted">
          Menampilkan <b className="font-semibold text-fg tabular-nums">{daftar.length.toLocaleString("id-ID")}</b> dari{" "}
          <b className="font-semibold text-fg tabular-nums">{(keadaan ? jumlah[keadaan] : jumlah.semua).toLocaleString("id-ID")}</b> akun
          {cari ? ` yang cocok dengan "${cari}"` : ""}
        </p>
        {(berikut || sp.sebelum) && (
          <div className="flex gap-2">
            <Link prefetch={false} href={tautan({})} className="btn btn-ghost border border-line">
              Ke awal
            </Link>
            {berikut && (
              <Link prefetch={false} href={tautan({ sebelum: berikut })} className="btn btn-ghost border border-line">
                Berikutnya
              </Link>
            )}
          </div>
        )}
      </div>
    </section>
    </>
  );
}

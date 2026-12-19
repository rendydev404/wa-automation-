import { Suspense } from "react";
import { LencanaPaket } from "@/components/lencana-paket";
import { tingkatPaket } from "@/lib/tingkat-paket";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ChevronRight, History, LayoutGrid, MessageCircle, Package, Receipt, Settings, ShieldAlert } from "lucide-react";
import { formatNomor, tanggal, waktuSingkatWib } from "@/lib/format";
import { nomorMilik } from "@/lib/numbers";
import { penggunaById } from "@/lib/pengguna";
import { kuotaBawaan, requireStaf } from "@/lib/session";
import { infoSesi } from "@/lib/wa";
import { AksiAkun, FormAiAkun, FormFunnel, FormKatalogPintar, FormBonusKuota, FormBlokir, FormKuota, FormNomorTambahan, HapusAkun, HentikanLangganan, PutuskanWa } from "../../form-admin";
import { BerikanPaket } from "../../berikan-paket";
import { sekarang } from "@/lib/db";
import { garisWaktu } from "@/lib/jejak-akun";
import { sebutKejadian } from "@/lib/jejak-akun-teks";
import { kursUsd } from "@/lib/kurs";
import { paketCustom } from "@/lib/paket-custom";
import { angka } from "@/lib/format";
import { kunciAnthropic, pengaturanAi, perkiraanPerBalasan } from "@/lib/ai";
import { aiUntukAkun, balasanTerpakai, daftarPaket, hakAkun, langgananAktif, pemakaianNyata, riwayatBonus, riwayatLangganan } from "@/lib/langganan";
import { MEREK } from "@/lib/merek";
import { asalAkun } from "@/lib/asal";
import { TEMPLAT_AI } from "@/lib/templat-ai-def";
import { followupAkun } from "@/lib/followup";
import { LABEL_ACK, LABEL_STATUS } from "@/lib/followup-def";
import { AntrekanUlang, FormTautChatCs } from "../../followup/followup-akun";
import { labelPeran, staf } from "@/lib/peran";
import { TabNomor, type TabNomorDef } from "@/components/tab-nomor";

export const metadata: Metadata = { title: `Kelola pengguna · ${MEREK}` };

const STATUS: Record<string, string> = {
  WORKING: "Terhubung",
  SCAN_QR_CODE: "Menunggu scan QR",
  STARTING: "Menyiapkan",
  FAILED: "Gagal",
  STOPPED: "Terputus",
  BELUM_ADA: "Belum tersambung",
};

export default function HalamanPengguna(props: PageProps<"/[lang]/admin/pengguna/[id]">) {
  return (
    <div>
      <nav aria-label="Jejak halaman" className="mb-5">
        <ol className="flex items-center gap-1.5 text-[13px]">
          <li>
            <Link href="/admin/pengguna" className="font-medium text-muted transition-colors hover:text-fg">
              Pengguna
            </Link>
          </li>
          <li aria-hidden>
            <ChevronRight className="size-3.5 text-faint" />
          </li>
          <li aria-current="page" className="font-medium text-fg">
            Kelola pengguna
          </li>
        </ol>
      </nav>
      <Suspense fallback={<div aria-hidden className="card h-[520px] animate-denyut" />}>
        <Isi params={props.params} />
      </Suspense>
    </div>
  );
}

async function Isi({ params }: { params: Promise<{ id: string }> }) {
  const admin = await requireStaf();
  const id = Number((await params).id);
  const u = Number.isInteger(id) && id > 0 ? await penggunaById(id) : undefined;
  if (!u) notFound();
  const [nomor, bawaan, hak, aktif, paket, atur, ai, riwayat, custom, kurs, nyata, bonus] = await Promise.all([
    nomorMilik(id),
    kuotaBawaan(),
    hakAkun(u),
    langgananAktif(id),
    daftarPaket({ semua: true, custom: true }),
    pengaturanAi(),
    aiUntukAkun(id),
    riwayatLangganan(id),
    paketCustom(),
    kursUsd(),
    pemakaianNyata(),
    riwayatBonus(id),
  ]);
  const usdCustom = perkiraanPerBalasan(custom.model);
  const kini = sekarang();
  const umum =
    atur.mode === "anthropic"
      ? `Claude API (${atur.model})`
      : atur.mode === "per_paket"
        ? `otomatis menurut paket (${aktif ? "berbayar: Claude API" : "tanpa paket: Hermes"})`
        : "Hermes";
  const terpakai = hak.balasan === null ? 0 : await balasanTerpakai(id, hak.periodeMulai);
  const diriSendiri = u.id === admin.id;
  // Akun admin hanya boleh diubah admin: developer internal tidak melihat tombol yang pasti ditolak server.
  const terkunci = u.peran === "admin" && admin.peran !== "admin";

  // Kuota nyata akun (sama dengan yang dipakai saat menambah nomor): override staf > paket aktif > kuota gratis.
  const kuotaNomor = hak.nomor;
  const tersambung = nomor.filter((n) => infoSesi(n.sesi).status === "WORKING").length;
  const persenBalasan = hak.balasan ? Math.min(100, Math.round((terpakai / hak.balasan) * 100)) : null;
  const masaPaket = hak.sampai
    ? `Sampai ${tanggal(hak.sampai)}`
    : hak.percobaanDitolak
      ? "Tanpa free trial (nomor WA pernah dipakai akun lain)"
      : hak.percobaanBelumMulai
        ? "Free trial belum dimulai (menunggu nomor WA pertama)"
        : hak.percobaan
          ? hak.percobaanSampai === null
            ? "Free trial tanpa batas waktu"
            : `Free trial ${hak.percobaanBerakhir ? "berakhir" : "sampai"} ${tanggal(hak.percobaanSampai)}`
          : "Kuota gratis bulanan";
  const mesinAi = ai.penyedia === "anthropic" ? `Claude API · ${atur.model}${ai.cadanganHermes ? " (cadangan Hermes)" : ""}` : "Hermes";

  const kartuPerangkat = (
    <Kartu
      judul="Perangkat WhatsApp"
      keterangan={`${nomor.length} dari ${kuotaNomor ?? "∞"} kuota${hak.nomorTambahan ? ` (+${hak.nomorTambahan} tambahan)` : ""} · ${tersambung} tersambung`}
      aksi={!terkunci ? <PutuskanWa id={u.id} jumlah={nomor.filter((n) => n.wa_id).length} /> : undefined}
      rapat
    >
      <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">
        {nomor.map((n) => {
          const s = infoSesi(n.sesi);
          const ok = s.status === "WORKING";
          return (
            <li key={n.id}>
              <Link href={`/nomor/${n.id}`} className="group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-subtle/60">
                <span aria-hidden className={`size-2 shrink-0 rounded-full ${ok ? "bg-success" : "bg-line"}`} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-semibold">{n.label}</span>
                  <span className="block text-[12.5px] text-muted tabular-nums">{n.wa_id ? formatNomor(n.wa_id) : "Belum ada nomor tertaut"}</span>
                </span>
                <span className="hidden shrink-0 text-right text-[12px] sm:block">
                  <span className={`block font-semibold ${ok ? "text-success" : "text-muted"}`}>{STATUS[s.status] ?? s.status}</span>
                  <span className={`block ${n.bot_aktif ? "text-accent" : "text-faint"}`}>{n.bot_aktif ? "AI aktif" : "AI mati"}</span>
                </span>
                <ChevronRight className="size-4 shrink-0 text-faint transition-colors group-hover:text-fg" aria-hidden />
              </Link>
              <p className="-mt-1.5 flex gap-3 px-5 pb-2.5 pl-10 text-[12px] sm:hidden">
                <span className={ok ? "font-semibold text-success" : "text-muted"}>{STATUS[s.status] ?? s.status}</span>
                <span className={n.bot_aktif ? "text-accent" : "text-faint"}>{n.bot_aktif ? "AI aktif" : "AI mati"}</span>
              </p>
            </li>
          );
        })}
        {nomor.length === 0 && <li className="px-5 py-8 text-center text-[13px] text-muted">Belum menambahkan nomor.</li>}
      </ul>
    </Kartu>
  );

  const kartuRiwayat = (
    <Kartu judul="Riwayat langganan" keterangan={riwayat.length ? `${riwayat.length} periode` : undefined} rapat>
      {riwayat.length ? (
        <ul className="max-h-[26rem] divide-y divide-line overflow-y-auto">
          {riwayat.map((l) => (
            <li key={l.id} className="flex items-start justify-between gap-3 px-5 py-3 text-[12.5px]">
              <span className="min-w-0">
                <span className="block truncate text-[13.5px] font-semibold">{l.nama_paket}</span>
                <span className="block text-muted tabular-nums">
                  {tanggal(l.mulai)} – {tanggal(l.sampai)}
                </span>
                <span className="block text-faint tabular-nums">
                  {angka(l.kuota_balasan)} balasan · {angka(l.kuota_nomor)} nomor · {l.sumber === "midtrans" ? "Midtrans" : "Admin"}
                </span>
              </span>
              <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold ${l.sampai > kini ? "bg-success-soft text-success" : "bg-subtle text-muted"}`}>{l.sampai > kini ? "Aktif" : "Berakhir"}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="px-5 py-8 text-center text-[13px] text-muted">Belum pernah berlangganan.</p>
      )}
    </Kartu>
  );

  const tab: TabNomorDef[] = [
    {
      id: "ringkasan",
      label: { id: "Ringkasan", en: "Overview" },
      ikon: <LayoutGrid />,
      isi: <div className="grid items-start gap-5 lg:grid-cols-2">{kartuPerangkat}{!staf(u.peran) && kartuRiwayat}</div>,
    },
  ];
  if (!staf(u.peran)) {
    tab.push({
      id: "paket",
      label: { id: "Paket & kuota", en: "Plan & quota" },
      ikon: <Package />,
      isi: (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
          <Kartu
            judul="Berikan / perpanjang paket"
            keterangan="Untuk pembayaran di luar gateway (transfer, tunai) atau kompensasi. Pembayarannya ikut tercatat di Transaksi."
            aksi={aktif ? <HentikanLangganan id={u.id} /> : undefined}
          >
            <BerikanPaket
              userId={u.id}
              paket={paket.map((p) => ({ id: p.id, kode: p.kode, nama: p.nama, harga: p.harga, durasi_hari: p.durasi_hari, kuota_nomor: p.kuota_nomor, kuota_balasan: p.kuota_balasan, aktif: p.aktif }))}
              sekarang={aktif ? { paket_id: aktif.paket_id, nama_paket: aktif.nama_paket, sampai: aktif.sampai, kuota_balasan: aktif.kuota_balasan } : null}
              kini={kini}
              saran={usdCustom === null ? null : { spek: custom, konteks: { usd: usdCustom, kurs, balasanPerNomorBulan: nyata.balasanPerNomorBulan } }}
            />
          </Kartu>
          <div className="min-w-0 space-y-5">
            <Kartu
              judul="Bonus kuota balasan AI"
              keterangan={`Gratis, tidak tercatat di Transaksi. Berlaku di periode ini (${hak.sampai ? `paket sampai ${tanggal(hak.sampai)}` : hak.percobaan ? "masa free trial" : "bulan ini"}).`}
            >
              <FormBonusKuota id={u.id} />
              {bonus.length > 0 && (
                <div className="mt-5 border-t border-line pt-4">
                  <p className="text-[11.5px] font-semibold tracking-[0.08em] text-muted uppercase">Riwayat bonus</p>
                  <ul className="mt-2 max-h-48 space-y-2.5 overflow-y-auto pr-1">
                    {bonus.map((x) => (
                      <li key={x.id} className="flex items-start justify-between gap-3 text-[12.5px]">
                        <span className="min-w-0">
                          <span className="block font-semibold tabular-nums">+{angka(x.jumlah)} balasan</span>
                          {x.catatan && <span className="block truncate text-muted">{x.catatan}</span>}
                        </span>
                        <span className="max-w-[45%] min-w-0 shrink text-right text-[11.5px] text-faint">
                          {tanggal(x.dibuat)}
                          {x.oleh_email && <span className="block truncate">{x.oleh_email}</span>}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </Kartu>
            <Kartu judul="Nomor WhatsApp tambahan" keterangan="Tambahan nomor di atas kuota paket, gratis. Bisa diberikan admin & developer, dengan masa berlaku; lewat masanya, mati otomatis.">
              <FormNomorTambahan
                id={u.id}
                tambahan={hak.nomorTambahan}
                mentah={u.nomor_tambahan}
                sampai={u.nomor_tambahan_sampai}
                dasar={(hak.nomor ?? 0) - hak.nomorTambahan}
                dipakai={nomor.length}
                kini={kini}
              />
            </Kartu>
            <Kartu judul="Kuota perangkat" keterangan="Mengganti kuota dasar dari paket. Nomor tambahan di atas tetap ditambahkan.">
              <FormKuota id={u.id} kuota={u.kuota_nomor} bawaan={bawaan} />
            </Kartu>
          </div>
        </div>
      ),
    });
  }
  tab.push({
    id: "pengaturan",
    label: { id: "Pengaturan", en: "Settings" },
    ikon: <Settings />,
    isi: (
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Kartu judul="Mesin AI akun" keterangan={`Sekarang dijawab: ${mesinAi}`}>
          <FormAiAkun id={u.id} penyedia={u.ai_penyedia} umum={umum} adaKunci={!!kunciAnthropic()} />
        </Kartu>
        {!staf(u.peran) && (
          <Kartu judul="Katalog Pintar" keterangan="Izin fitur katalog per nomor WhatsApp. Pilih nomor mana saja yang boleh memakainya dan berapa lama; lewat masanya, mati otomatis.">
            <FormKatalogPintar id={u.id} nomor={nomor.map((n) => ({ id: n.id, label: n.label, wa_id: n.wa_id, nyala: n.katalog_pintar, sampai: n.katalog_pintar_sampai }))}
              berbayar={!!u.paket_nama}
              kini={kini}
            />
          </Kartu>
        )}
        <Kartu judul="Funnel Lead" keterangan="Fitur custom: izin per nomor WhatsApp. Pilih nomor mana saja yang boleh memakainya dan berapa lama; lewat masanya, mati otomatis.">
          <FormFunnel id={u.id} nomor={nomor.map((n) => ({ id: n.id, label: n.label, wa_id: n.wa_id, nyala: n.funnel, sampai: n.funnel_sampai }))}
            berbayar={!!u.paket_nama || staf(u.peran)}
            kini={kini}
          />
        </Kartu>
      </div>
    ),
  });
  if (!staf(u.peran)) {
    tab.push({
      id: "aktivitas",
      label: { id: "Aktivitas", en: "Activity" },
      ikon: <History />,
      isi: (
        <div className="max-w-2xl">
          <Suspense fallback={<div aria-hidden className="card h-56 animate-denyut" />}>
            <AktivitasAkun id={u.id} />
          </Suspense>
        </div>
      ),
    });
    tab.push({
      id: "followup",
      label: { id: "Follow-up WA", en: "WA follow-up" },
      ikon: <MessageCircle />,
      isi: (
        <div className="max-w-2xl">
          <Suspense fallback={<div aria-hidden className="card h-56 animate-denyut" />}>
            <FollowupAkun id={u.id} />
          </Suspense>
        </div>
      ),
    });
  }
  tab.push({
    id: "akses",
    label: { id: "Akses & keamanan", en: "Access & security" },
    ikon: <ShieldAlert />,
    isi: (
      <div className="grid items-start gap-5 lg:grid-cols-2">
        <Kartu judul="Tindakan akun" keterangan="Peran, password, dan sesi login.">
          <AksiAkun id={u.id} nama={u.nama} email={u.email} jumlahNomor={nomor.length} peran={u.peran} pelakuAdmin={admin.peran === "admin"} diriSendiri={diriSendiri} tanpaHapus />
        </Kartu>
        {!diriSendiri && !terkunci && (
          <Kartu judul="Zona bahaya" bahaya>
            <h3 className="text-[13.5px] font-bold">{u.status === "diblokir" ? "Akun diblokir" : "Blokir akun"}</h3>
            <div className="mt-2">
              <FormBlokir id={u.id} diblokir={u.status === "diblokir"} alasan={u.alasan_blokir} />
            </div>
            <div className="mt-5 border-t border-line pt-4">
              <h3 className="text-[13.5px] font-bold text-danger">Hapus akun</h3>
              <p className="mt-0.5 text-[12.5px] text-muted">Semua nomor, Informasi Usaha, dan histori percakapannya ikut terhapus permanen.</p>
              <div className="mt-3">
                <HapusAkun id={u.id} nama={u.nama} email={u.email} jumlahNomor={nomor.length} />
              </div>
            </div>
          </Kartu>
        )}
      </div>
    ),
  });

  return (
    <div className="space-y-6">
      <header className="flex min-w-0 items-start gap-4">
        <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-ink text-xl font-bold text-ink-signal uppercase">
          <span aria-hidden className="kisi-tinta absolute inset-0" />
          <span className="relative">{(u.nama || u.email).charAt(0)}</span>
        </span>
        {/* Nama & email akun: klik di dalamnya tercatat "(isi privat)" (analitik tidak menyimpan teks data pribadi). */}
        <div className="min-w-0 flex-1">
          <div data-analitik-privat className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-2xl font-bold tracking-tight">{u.nama || "(tanpa nama)"}</h1>
            {staf(u.peran) && <span className="rounded-md bg-accent-soft px-2 py-0.5 text-[11px] font-bold text-accent uppercase">{labelPeran(u.peran)}</span>}
            {u.paket_nama && <LencanaPaket tingkat={tingkatPaket(u.paket_kode, u.paket_nama)} nama={u.paket_nama} />}
            {u.google && <span className="rounded-md bg-subtle px-2 py-0.5 text-[11px] font-bold text-muted uppercase">Google</span>}
            {u.status === "diblokir" ? (
              <span className="rounded-full bg-danger-soft px-2.5 py-1 text-[11.5px] font-semibold text-danger">Diblokir</span>
            ) : (
              <span className="rounded-full bg-success-soft px-2.5 py-1 text-[11.5px] font-semibold text-success">Aktif</span>
            )}
          </div>
          <p data-analitik-privat className="mt-0.5 truncate text-muted">{u.email}</p>
          <p className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[12.5px] text-muted">
            <span>
              Terdaftar <span className="font-semibold text-fg">{tanggal(u.created_at)}</span>
            </span>
            <span>
              Login terakhir <span className="font-semibold text-fg">{u.login_terakhir ? waktuSingkatWib(u.login_terakhir) : "belum pernah"}</span>
            </span>
            <Suspense fallback={null}>
              <AsalDaftar id={u.id} />
            </Suspense>
            {u.telepon && (
              <span data-analitik-privat>
                WhatsApp <span className="font-semibold text-fg tabular-nums">{formatNomor(u.telepon)}</span>
              </span>
            )}
            <Link href={`/admin/transaksi?q=${u.id}`} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <Receipt className="size-3.5" aria-hidden /> Transaksi
            </Link>
            <Link href={`/admin/analitik?pengguna=${u.id}`} className="inline-flex items-center gap-1 font-semibold text-accent hover:underline">
              <Activity className="size-3.5" aria-hidden /> Analitik
            </Link>
          </p>
        </div>
      </header>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {staf(u.peran) ? (
          <Angka label="Peran" nilai={labelPeran(u.peran)} sub="Akses panel admin" />
        ) : (
          <Angka label="Paket" nilai={hak.paket} sub={masaPaket} />
        )}
        <Angka
          label="Balasan AI"
          nilai={`${angka(terpakai)} / ${hak.balasan === null ? "∞" : angka(hak.balasan)}`}
          sub={hak.bonus > 0 ? `Termasuk bonus +${angka(hak.bonus)}` : persenBalasan === null ? "Tanpa batas" : `${persenBalasan}% terpakai`}
          persen={persenBalasan}
        />
        <Angka label="Perangkat WA" nilai={`${nomor.length} / ${kuotaNomor ?? "∞"}`} sub={`${tersambung} tersambung${hak.nomorTambahan ? ` · +${hak.nomorTambahan} tambahan` : ""}`} />
        {staf(u.peran) ? (
          <Angka label="Mesin AI" nilai={ai.penyedia === "anthropic" ? "Claude API" : "Hermes"} sub={ai.penyedia === "anthropic" ? atur.model : "Bawaan"} />
        ) : (
          <Angka
            label="Riwayat order"
            nilai={u.jumlah_order ? `${u.jumlah_order}x order` : "Belum pernah"}
            sub={u.jumlah_order >= 2 ? `Re-order ${u.jumlah_order - 1}x` : u.jumlah_order === 1 ? "Pembeli baru" : "Belum membeli"}
            href={u.jumlah_order ? `/admin/transaksi?q=${u.id}&s=lunas` : undefined}
          />
        )}
      </div>

      <TabNomor tab={tab} />
    </div>
  );
}

async function AktivitasAkun({ id }: { id: number }) {
  const daftar = await garisWaktu(id);
  return (
    <Kartu judul="Aktivitas" keterangan={`${daftar.length} kejadian terbaru: pembayaran, WhatsApp, kuota, dan follow-up.`} rapat>
      <ol data-analitik-privat className="divide-y divide-line">
        {daftar.map((k, i) => {
          const { teks, rinci, nada } = sebutKejadian(k);
          return (
            <li key={i} className="flex items-start gap-3 px-5 py-3 text-[13px]">
              <span aria-hidden className={`mt-1.5 size-2 shrink-0 rounded-full ${nada}`} />
              <span className="min-w-0 flex-1">
                <span className="block font-semibold">{teks}</span>
                {rinci && <span className="line-clamp-2 block break-words text-muted">{rinci}</span>}
              </span>
              <time className="shrink-0 text-[12px] text-faint tabular-nums">{waktuSingkatWib(k.pada)}</time>
            </li>
          );
        })}
      </ol>
    </Kartu>
  );
}

/** Kartu bagian: judul + keterangan singkat di kepala, aksi opsional di kanan. `rapat` = isi menempel tepi (daftar). */
function Kartu({ judul, keterangan, aksi, bahaya, rapat, children }: { judul: string; keterangan?: string; aksi?: React.ReactNode; bahaya?: boolean; rapat?: boolean; children: React.ReactNode }) {
  return (
    <section className={`card min-w-0 overflow-hidden ${bahaya ? "border-danger/30" : ""}`}>
      <div className={`flex flex-wrap items-start justify-between gap-3 px-5 pt-4 ${rapat ? "border-b border-line pb-3.5" : ""}`}>
        <div className="min-w-0">
          <h2 className={`text-[15px] font-bold ${bahaya ? "text-danger" : ""}`}>{judul}</h2>
          {keterangan && <p className="mt-0.5 text-[12.5px] text-muted">{keterangan}</p>}
        </div>
        {aksi}
      </div>
      <div className={rapat ? "" : "px-5 pt-4 pb-5"}>{children}</div>
    </section>
  );
}

/** Kotak angka ringkas di bawah kepala halaman. */
function Angka({ label, nilai, sub, persen, href }: { label: string; nilai: string; sub: string; persen?: number | null; href?: string }) {
  const isi = (
    <>
      <p className="text-[11.5px] font-semibold tracking-[0.06em] text-muted uppercase">{label}</p>
      <p className="mt-1 truncate text-[17px] font-bold tabular-nums">{nilai}</p>
      {persen != null && (
        <span aria-hidden className="mt-2 block h-1.5 overflow-hidden rounded-full bg-subtle">
          <span className={`block h-full rounded-full ${persen >= 90 ? "bg-danger" : persen >= 70 ? "bg-warning" : "bg-accent"}`} style={{ width: `${Math.max(persen, 2)}%` }} />
        </span>
      )}
      <p className="mt-1 truncate text-[12px] text-muted" title={sub}>
        {sub}
      </p>
    </>
  );
  return href ? (
    <Link href={href} className="card block min-w-0 px-4 py-3.5 transition-colors hover:border-accent/40">
      {isi}
    </Link>
  ) : (
    <div className="card min-w-0 px-4 py-3.5">{isi}</div>
  );
}

/** Asal pendaftar dari LP industri / iklan (users.asal_*, diisi saat daftar). Akun lama atau daftar langsung = "Langsung". */
async function AsalDaftar({ id }: { id: number }) {
  const a = await asalAkun(id);
  const utm = a?.utm ?? {};
  const industri = a?.industri ? (TEMPLAT_AI.find((x) => x.slug === a.industri)?.label ?? a.industri) : null;
  const iklan = [utm.utm_source, utm.utm_medium, utm.utm_campaign].filter(Boolean).join(" / ");
  const klik = ["fbclid", "ttclid", "gclid"].filter((k) => utm[k]).map((k) => ({ fbclid: "Meta", ttclid: "TikTok", gclid: "Google" })[k]);
  const bagian = [
    industri && `LP ${industri}${a?.lp ? ` (${a.lp})` : ""}`,
    !industri && a?.lp && `LP ${a.lp}`,
    iklan,
    utm.paket && `paket ${utm.paket}`,
    klik.length && `klik iklan ${klik.join(", ")}`,
  ].filter(Boolean);
  return (
    <span className="min-w-0 break-words" title={a?.utm ? JSON.stringify(a.utm) : undefined}>
      Asal <span className="font-semibold text-fg">{bagian.length ? bagian.join(" · ") : "langsung"}</span>
    </span>
  );
}

/** Follow-up WhatsApp nomor CS untuk akun ini: chat tujuan (otomatis / manual), status, dan isian nomor fallback. */
async function FollowupAkun({ id }: { id: number }) {
  const f = await followupAkun(id);
  const b = f.baris;
  return (
    <section className="card p-4 sm:p-5">
      <h2 className="text-[15px] font-bold">Follow-up WhatsApp</h2>
      <p className="mt-0.5 text-[13px] text-muted">
        {f.tanpaNomorCs
          ? "Nomor CS follow-up belum diatur (Admin › Follow-up WA)."
          : f.chat
            ? `Tujuan: ${f.chat.nama || "(tanpa nama)"}${f.chat.telepon ? ` · ${formatNomor(f.chat.telepon)}` : ""}${f.chat.manual ? " · ditautkan manual" : " · cocok otomatis"}`
            : "Belum ada chat CS yang cocok: akun ini tidak akan dikirimi follow-up sampai nomornya diisi di bawah."}
      </p>
      {b && (
        <div className="mt-3 rounded-xl bg-subtle px-3.5 py-2.5 text-[12.5px]">
          <p className="font-semibold">
            {LABEL_STATUS[b.status]}
            {b.tahap > 0 && <span className="font-normal text-muted"> · {b.tahap} pesan terkirim</span>}
          </p>
          {b.terkirim1 && <p className="text-muted">Sapaan {waktuSingkatWib(b.terkirim1)} · {LABEL_ACK[Math.min(4, b.ack1)]}</p>}
          {b.terkirim2 && <p className="text-muted">Pengingat {waktuSingkatWib(b.terkirim2)} · {LABEL_ACK[Math.min(4, b.ack2)]}</p>}
          {b.dibalas && <p className="text-success">Dibalas {waktuSingkatWib(b.dibalas)}</p>}
          {b.alasan && <p className="text-muted">{b.alasan}</p>}
          {b.tahap === 0 && (b.status === "batal" || b.status === "gagal") && (
            <div className="mt-2 flex justify-end">
              <AntrekanUlang id={id} />
            </div>
          )}
        </div>
      )}
      {!f.tanpaNomorCs && (
        <div className="mt-4">
          <FormTautChatCs id={id} manual={f.chat?.manual ? f.chat.telepon : null} />
        </div>
      )}
    </section>
  );
}

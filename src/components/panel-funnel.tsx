"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Bot, CircleHelp, Download, FileSpreadsheet, FileText, Funnel, Loader2, Pencil, UserRound, X } from "lucide-react";
import type { KontakFunnel } from "@/lib/funnel";
import { KETERANGAN_TAHAP, MAKS_NAMA_TAHAP, PERIODE_FUNNEL, type PeriodeFunnel, type RekapFunnel, TAHAP_BAWAAN, persenDari, sampaiTahap } from "@/lib/funnel-def";
import { angka, formatNomor, tanggal } from "@/lib/format";
import { useBahasa } from "./bahasa";
import { LencanaMinat } from "./conversation-history";
import { TUR_FUNNEL } from "./isi-tur";
import { useTurOpsional } from "./tur";

/** Warna penanda tiap tahap (urutan Inquiry -> Paid): netral -> aksen -> sukses. */
const WARNA_TAHAP = ["bg-subtle text-muted", "bg-warning-soft text-warning", "bg-accent-soft text-accent", "bg-success-soft text-success"];
const BATANG_TAHAP = ["bg-line-strong", "bg-warning", "bg-accent", "bg-success"];

interface Data {
  rekap: RekapFunnel;
  daftar: KontakFunnel[];
  adaLagi: boolean;
}

/**
 * Funnel Lead satu nomor (src/lib/funnel.ts): rekap jumlah kontak per tahap untuk lead yang masuk dalam periode, daftar
 * kontak (bisa disaring per tahap, tahapnya bisa dikoreksi), nama tahap, dan ekspor Excel/PDF bermerek + CSV. Data awal dari server; ganti
 * periode/tahap = satu permintaan (yang basi diabaikan).
 */
export function PanelFunnel({ numberId, nama: namaAwal, aktif, awal }: { numberId: number; nama: string[]; aktif: boolean; awal: Data }) {
  const { b, t } = useBahasa();
  const [nama, setNama] = useState(namaAwal);
  const [periode, setPeriode] = useState<PeriodeFunnel>(30);
  const [tahap, setTahap] = useState(0);
  const [data, setData] = useState(awal);
  const [memuat, setMemuat] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const [ubahNama, setUbahNama] = useState(false);
  const permintaan = useRef(0);
  const tur = useTurOpsional();

  // Datang dari pengumuman "Fitur baru" (?tur=funnel): buka tab Funnel, putar panduannya, buang parameternya.
  const turDiminta = useSearchParams().get("tur") === "funnel";
  useEffect(() => {
    if (!turDiminta) return;
    let lanjut: ReturnType<typeof setTimeout> | undefined;
    const id = setTimeout(() => {
      window.dispatchEvent(new CustomEvent("nomor:tab", { detail: "funnel" }));
      lanjut = setTimeout(() => {
        tur?.mulai("funnel", TUR_FUNNEL(t));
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

  const ambil = async (o: { hari: number; tahap: number; kursor?: { t: number; k: string } }) => {
    const q = new URLSearchParams({ nomor: String(numberId), hari: String(o.hari), tahap: String(o.tahap) });
    if (o.kursor) {
      q.set("t", String(o.kursor.t));
      q.set("k", o.kursor.k);
    }
    const r = await fetch(`/api/funnel?${q}`, { cache: "no-store" });
    const j = (await r.json().catch(() => ({}))) as Partial<Data> & { error?: string };
    if (!r.ok) throw new Error(j.error ?? t("Gagal memuat data.", "Couldn't load data."));
    return j as Data & { rekap: RekapFunnel | null };
  };

  const muat = async (hari: PeriodeFunnel, th: number) => {
    const no = ++permintaan.current;
    setMemuat(true);
    setGalat(null);
    try {
      const j = await ambil({ hari, tahap: th });
      if (no !== permintaan.current) return;
      setData({ rekap: j.rekap ?? data.rekap, daftar: j.daftar, adaLagi: j.adaLagi });
    } catch (e) {
      if (no === permintaan.current) setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      if (no === permintaan.current) setMemuat(false);
    }
  };

  const pilihPeriode = (p: PeriodeFunnel) => {
    setPeriode(p);
    void muat(p, tahap);
  };
  const pilihTahap = (n: number) => {
    const baru = tahap === n ? 0 : n;
    setTahap(baru);
    void muat(periode, baru);
  };

  const muatLagi = async () => {
    const akhir = data.daftar[data.daftar.length - 1];
    if (!akhir) return;
    const no = permintaan.current;
    setMemuat(true);
    try {
      const j = await ambil({ hari: periode, tahap, kursor: { t: akhir.pada[0]!, k: akhir.kunci } });
      if (no !== permintaan.current) return;
      setData((d) => ({ ...d, daftar: [...d.daftar, ...j.daftar.filter((x) => !d.daftar.some((y) => y.kunci === x.kunci))], adaLagi: j.adaLagi }));
    } catch (e) {
      setGalat(e instanceof Error ? e.message : String(e));
    } finally {
      setMemuat(false);
    }
  };

  const koreksi = async (k: KontakFunnel, baru: number) => {
    if (baru === k.tahap) return;
    setGalat(null);
    // Langsung terlihat; rekap & daftar disegarkan dari server sesudahnya (satu permintaan).
    setData((d) => ({ ...d, daftar: d.daftar.map((x) => (x.kunci === k.kunci ? { ...x, tahap: baru, otomatis: false } : x)) }));
    const r = await fetch("/api/funnel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number_id: numberId, aksi: "tahap", kunci: k.kunci, tahap: baru }) });
    if (!r.ok) setGalat(((await r.json().catch(() => ({}))) as { error?: string }).error ?? t("Gagal menyimpan.", "Couldn't save."));
    void muat(periode, tahap);
  };

  const { per, total } = data.rekap;
  const sampai = sampaiTahap(per);
  const labelPeriode = (p: number) => (p === 0 ? t("Semua", "All") : t(`${p} hari`, `${p} days`));
  const ekspor = (jenis: "kontak" | "pesan" | "excel" | "pdf") =>
    `/api/funnel/ekspor?nomor=${numberId}&jenis=${jenis}${jenis === "pdf" ? `&hari=${periode}&tahap=${tahap}` : ""}`;

  return (
    <section className="card" data-tur="funnel">
      <div className="flex flex-col gap-3 border-b border-line px-5 py-4 sm:flex-row sm:items-start sm:justify-between sm:px-6">
        <div className="min-w-0">
          <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight">
            <Funnel className="size-4 shrink-0 text-accent" aria-hidden />
            Funnel Lead
          </h2>
          <p className="hint mt-0.5">
            {t(
              "Tahap tiap calon pelanggan dinilai AI otomatis dari isi chat dan hanya naik. Label minat (panas/hangat/dingin) tetap terpisah.",
              "Each lead's stage is judged automatically by the AI from the chat and only moves up. Interest labels (hot/warm/cold) stay separate.",
            )}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5 self-start">
        {tur && (
          <button type="button" onClick={() => tur.mulai("funnel", TUR_FUNNEL(t))} className="inline-flex h-9 items-center gap-1.5 rounded-lg px-2 text-[12.5px] font-semibold text-accent hover:bg-accent-soft" data-analitik="Panduan Funnel Lead">
            <CircleHelp className="size-4" aria-hidden />
            <span className="max-sm:sr-only">{t("Panduan", "Guide")}</span>
          </button>
        )}
        <div role="group" aria-label={t("Periode lead masuk", "Lead entry period")} className="inline-flex rounded-lg bg-subtle p-0.5">
          {PERIODE_FUNNEL.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={periode === p}
              onClick={() => pilihPeriode(p)}
              className={`h-8 rounded-md px-3 text-[12.5px] font-semibold transition-colors ${periode === p ? "bg-surface text-fg shadow-sm" : "text-muted hover:text-fg"}`}
            >
              {labelPeriode(p)}
            </button>
          ))}
        </div>
        </div>
      </div>

      <div className="space-y-5 px-5 py-5 sm:px-6">
        {!aktif && (
          <p className="rounded-lg bg-warning-soft px-3 py-2 text-[12.5px] font-semibold text-warning">
            {t("Paket akun sedang tidak aktif: tahap kontak baru tidak diperbarui otomatis sampai paket aktif lagi.", "The account's plan isn't active: new stages won't update automatically until the plan is active again.")}
          </p>
        )}

        {/* Rekap per tahap: jumlah kontak yang SEKARANG di tahap itu + persen yang sudah sampai tahap itu. */}
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-tur="funnel-tahap">
          {nama.map((n, i) => {
            const pilih = tahap === i + 1;
            const pct = persenDari(sampai[i], total);
            return (
              <button
                key={i}
                type="button"
                aria-pressed={pilih}
                onClick={() => pilihTahap(i + 1)}
                title={KETERANGAN_TAHAP[i]}
                className={`rounded-xl border p-3.5 text-left transition-colors sm:p-4 ${pilih ? "border-accent bg-accent-soft/50 ring-1 ring-accent" : "border-line hover:border-line-strong hover:bg-subtle/50"}`}
              >
                <span className="flex items-center gap-2">
                  <span className={`grid size-5 shrink-0 place-items-center rounded-md text-[11px] font-bold ${WARNA_TAHAP[i]}`}>{i + 1}</span>
                  <span className="truncate text-[12.5px] font-semibold text-muted">{n}</span>
                </span>
                <span className="mt-2 block text-2xl font-bold tracking-tight tabular-nums sm:text-[28px]">{angka(per[i], b)}</span>
                <span className="mt-2 block h-1.5 overflow-hidden rounded-full bg-subtle" aria-hidden>
                  <span className={`block h-full rounded-full ${BATANG_TAHAP[i]}`} style={{ width: `${pct ?? 0}%` }} />
                </span>
                <span className="mt-1.5 block text-[11.5px] text-muted tabular-nums">
                  {i === 0
                    ? t(`dari ${angka(total)} lead`, `of ${angka(total, b)} leads`)
                    : pct === null
                      ? "–"
                      : t(`${angka(sampai[i])} sampai tahap ini (${pct.toLocaleString("id-ID")}%)`, `${angka(sampai[i], b)} reached (${pct}%)`)}
                </span>
              </button>
            );
          })}
        </div>

        {galat && <p className="rounded-lg bg-danger-soft px-3 py-2 text-[12.5px] font-semibold text-danger">{galat}</p>}

        {/* Daftar kontak */}
        <div data-tur="funnel-kontak">
          <div className="mb-2 flex items-center justify-between gap-3">
            <p className="text-xs font-semibold tracking-wide text-faint uppercase">
              {tahap ? t(`Kontak di tahap ${nama[tahap - 1]}`, `Contacts at ${nama[tahap - 1]}`) : t("Semua kontak", "All contacts")}
            </p>
            <span className="flex items-center gap-2">
              {memuat && <Loader2 className="size-4 animate-spin text-faint" aria-label={t("Memuat", "Loading")} />}
              {tahap > 0 && (
                <button type="button" onClick={() => pilihTahap(tahap)} className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">
                  <X className="size-3.5" aria-hidden />
                  {t("Semua tahap", "All stages")}
                </button>
              )}
            </span>
          </div>
          {data.daftar.length === 0 ? (
            <div className="rounded-xl border border-dashed border-line-strong px-4 py-8 text-center text-[13px] text-muted">
              <UserRound className="mx-auto mb-2 size-6 text-faint" aria-hidden />
              {total === 0
                ? t("Belum ada lead di periode ini. Kontak masuk ke sini begitu AI menilai chat-nya sebagai calon pelanggan.", "No leads in this period yet. Contacts appear here once the AI judges their chat as a potential customer.")
                : t("Tidak ada kontak di tahap ini.", "No contacts at this stage.")}
            </div>
          ) : (
            <ul data-analitik-privat className="divide-y divide-line rounded-xl border border-line">
              {data.daftar.map((k) => (
                <li key={k.kunci} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 sm:flex-nowrap">
                  <span className={`grid size-9 shrink-0 place-items-center rounded-full text-[13px] font-bold uppercase ${WARNA_TAHAP[k.tahap - 1]}`} aria-hidden>
                    {(k.nama ?? "#").trim().charAt(0) || "#"}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-1.5 text-[13.5px] leading-snug font-semibold [overflow-wrap:anywhere]">
                      {k.nama || (k.telepon ? formatNomor(k.telepon) : t("Tanpa nama", "No name"))}
                      <span className="text-[11px]">
                        <LencanaMinat minat={k.minat as 0 | 1 | 2 | null} t={t} />
                      </span>
                    </p>
                    <p className="text-[12px] text-muted tabular-nums">
                      {k.nama && k.telepon ? `${formatNomor(k.telepon)} · ` : ""}
                      {t(`Masuk ${tanggal(k.pada[0]!, "id")}`, `Joined ${tanggal(k.pada[0]!, b)}`)}
                    </p>
                  </div>
                  <label className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:pl-12">
                    <span className="inline-flex items-center gap-1 text-[11.5px] text-faint" title={k.otomatis ? t("Dinilai AI otomatis", "Set automatically by the AI") : t("Dikoreksi manual", "Corrected manually")}>
                      {k.otomatis ? <Bot className="size-3.5" aria-hidden /> : <Pencil className="size-3.5" aria-hidden />}
                      {k.otomatis ? t("otomatis", "auto") : t("manual", "manual")}
                    </span>
                    <span className="sr-only">{t(`Tahap ${k.nama ?? ""}`, `Stage of ${k.nama ?? ""}`)}</span>
                    <select value={k.tahap} onChange={(e) => void koreksi(k, Number(e.target.value))} className="field h-8 w-auto min-w-36 py-0 pr-8 text-[12.5px] font-semibold max-sm:flex-1">
                      {nama.map((n, i) => (
                        <option key={i} value={i + 1}>
                          {i + 1}. {n}
                        </option>
                      ))}
                    </select>
                  </label>
                </li>
              ))}
            </ul>
          )}
          {data.adaLagi && (
            <button type="button" onClick={() => void muatLagi()} disabled={memuat} className="btn btn-ghost mt-2 h-9 w-full">
              {t("Muat lagi", "Load more")}
            </button>
          )}
        </div>

        {/* Ekspor & nama tahap */}
        <div className="grid gap-3 lg:grid-cols-2">
          <div className="rounded-xl bg-subtle/70 px-4 py-3.5" data-tur="funnel-ekspor">
            <p className="flex items-center gap-1.5 text-[13px] font-semibold">
              <Download className="size-4 text-accent" aria-hidden />
              {t("Ekspor laporan", "Export report")}
            </p>
            <p className="hint mt-0.5">
              {t(
                "Excel: data lengkap & rapi berlogo ChatGercep (ringkasan, kontak + semua label, riwayat chat 30 hari). PDF: laporan siap dibagikan, mengikuti periode & tahap yang sedang dipilih.",
                "Excel: complete, tidy data with the ChatGercep logo (summary, contacts + all labels, 30-day chat history). PDF: a shareable report that follows the period & stage selected above.",
              )}
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <a href={ekspor("excel")} download className="btn btn-primary h-9 px-3" data-analitik="Ekspor Excel funnel">
                <FileSpreadsheet className="size-4" aria-hidden />
                Excel
              </a>
              <a href={ekspor("pdf")} download className="btn btn-ghost h-9 px-3" data-analitik="Ekspor PDF funnel">
                <FileText className="size-4" aria-hidden />
                PDF
                <span className="text-[11.5px] font-medium text-muted">
                  · {labelPeriode(periode)}
                  {tahap ? ` · ${nama[tahap - 1]}` : ""}
                </span>
              </a>
            </div>
            <p className="mt-2.5 text-[12px] text-muted">
              {t("Untuk impor ke database: ", "For database import: ")}
              <a href={ekspor("kontak")} download className="font-semibold text-accent hover:underline" data-analitik="Ekspor kontak funnel">
                {t("CSV kontak", "Contacts CSV")}
              </a>
              {" · "}
              <a href={ekspor("pesan")} download className="font-semibold text-accent hover:underline" data-analitik="Ekspor riwayat chat funnel">
                {t("CSV riwayat chat", "Chat history CSV")}
              </a>
            </p>
          </div>
          <div className="rounded-xl bg-subtle/70 px-4 py-3.5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-[13px] font-semibold">{t("Nama tahap", "Stage names")}</p>
                <p className="hint mt-0.5">{t("Sesuaikan dengan usaha Anda, mis. “Trial” jadi “Survei lokasi”. Urutannya tetap.", "Match your business, e.g. “Trial” to “Site visit”. The order stays.")}</p>
              </div>
              {!ubahNama && (
                <button type="button" onClick={() => setUbahNama(true)} className="btn btn-ghost h-8 shrink-0 px-2.5 text-[12.5px]">
                  <Pencil className="size-3.5" aria-hidden />
                  {t("Ubah", "Edit")}
                </button>
              )}
            </div>
            {ubahNama ? (
              <FormNama
                numberId={numberId}
                nama={nama}
                onSelesai={(n) => {
                  if (n) setNama(n);
                  setUbahNama(false);
                }}
              />
            ) : (
              <p className="mt-2 text-[12.5px] font-semibold text-fg">{nama.join(" → ")}</p>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}

function FormNama({ numberId, nama, onSelesai }: { numberId: number; nama: string[]; onSelesai: (nama: string[] | null) => void }) {
  const { t } = useBahasa();
  const [isi, setIsi] = useState(nama);
  const [sibuk, setSibuk] = useState(false);
  const [galat, setGalat] = useState<string | null>(null);
  const simpan = async (e: FormEvent) => {
    e.preventDefault();
    setSibuk(true);
    setGalat(null);
    const r = await fetch("/api/funnel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ number_id: numberId, aksi: "nama", nama: isi }) });
    const j = (await r.json().catch(() => ({}))) as { nama?: string[]; error?: string };
    setSibuk(false);
    if (!r.ok || !j.nama) return setGalat(j.error ?? t("Gagal menyimpan.", "Couldn't save."));
    onSelesai(j.nama);
  };
  return (
    <form onSubmit={simpan} className="mt-3 space-y-2">
      <div className="grid grid-cols-2 gap-2">
        {isi.map((n, i) => (
          <label key={i} className="block">
            <span className="mb-1 block text-[11.5px] font-semibold text-muted">{t(`Tahap ${i + 1}`, `Stage ${i + 1}`)}</span>
            <input value={n} maxLength={MAKS_NAMA_TAHAP} placeholder={TAHAP_BAWAAN[i]} onChange={(e) => setIsi((x) => x.map((y, j) => (j === i ? e.target.value : y)))} className="field h-9" />
          </label>
        ))}
      </div>
      {galat && <p className="text-[12.5px] text-danger">{galat}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={sibuk} className="btn btn-primary h-9 px-3">
          {sibuk && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {t("Simpan", "Save")}
        </button>
        <button type="button" onClick={() => setIsi([...TAHAP_BAWAAN])} className="btn btn-ghost h-9 px-3">
          {t("Kembalikan bawaan", "Reset to default")}
        </button>
        <button type="button" onClick={() => onSelesai(null)} className="btn btn-ghost h-9 px-3">
          {t("Batal", "Cancel")}
        </button>
      </div>
    </form>
  );
}

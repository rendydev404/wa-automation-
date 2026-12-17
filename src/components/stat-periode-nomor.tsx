"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";
import { Bot, CalendarRange, Flame, Loader2, MessageCircleMore, Users } from "lucide-react";
import { angkaNomorCustomAction } from "@/app/actions";
import { type Bahasa, pembuatT } from "@/lib/bahasa";
import { angka } from "@/lib/format";
import {
  type AngkaPeriode,
  type PeriodeNomor,
  type PeriodeTetap,
  HARI_RIWAYAT_CHAT,
  LABEL_PERIODE,
  MAKS_HARI_CUSTOM,
  PERIODE_TETAP,
  bacaPeriodeNomor,
  geserHari,
  periksaCustom,
  tanggalSah,
  teksPembanding,
  teksRentang,
} from "@/lib/periode-nomor";
import { Delta, KartuStat, Meter, Sparkline } from "./stat";
import { TUR_PERIODE } from "./isi-tur";
import { useTurOpsional } from "./tur";

/**
 * Kartu statistik detail nomor dengan pemilih periode. Kelima periode tetap sudah dikirim server dalam satu tampilan,
 * jadi berpindah periode hanya mengganti URL (?periode=, history API yang terhubung ke router Next) tanpa permintaan
 * ke server. "Custom" meminta angka rentang itu sekali lewat server action (dua query kecil).
 */
export function StatPeriodeNomor({
  numberId,
  b,
  hariIni,
  tetap,
  pelangganTotal,
  masukTotal,
}: {
  numberId: number;
  b: Bahasa;
  hariIni: string;
  tetap: Record<PeriodeTetap, AngkaPeriode>;
  pelangganTotal: number;
  masukTotal: number;
}) {
  const t = useMemo(() => pembuatT(b), [b]);
  const sp = useSearchParams();
  const periode = bacaPeriodeNomor(sp.get("periode"));
  const urlDari = sp.get("dari");
  const urlSampai = sp.get("sampai");
  const [custom, setCustom] = useState<AngkaPeriode | null>(null);
  const [dari, setDari] = useState(tanggalSah(urlDari) ? urlDari : geserHari(hariIni, -13));
  const [sampai, setSampai] = useState(tanggalSah(urlSampai) ? urlSampai : hariIni);
  const [galat, setGalat] = useState<string | null>(null);
  const [tunggu, mulai] = useTransition();
  const dimuat = useRef(false);
  const tur = useTurOpsional();
  const turDiminta = sp.get("tur") === "periode";

  // Datang dari pengumuman "Fitur baru" (?tur=periode): putar panduannya, lalu buang parameternya.
  useEffect(() => {
    if (!turDiminta || !tur) return;
    const id = setTimeout(() => {
      tur.mulai("periode", TUR_PERIODE(t));
      const u = new URL(location.href);
      u.searchParams.delete("tur");
      history.replaceState(history.state, "", u);
    }, 900);
    return () => clearTimeout(id);
  }, [turDiminta, tur, t]);

  const gantiUrl = (p: PeriodeNomor, r?: { dari: string; sampai: string }) => {
    const u = new URL(window.location.href);
    if (p === "hari") u.searchParams.delete("periode");
    else u.searchParams.set("periode", p);
    if (r) {
      u.searchParams.set("dari", r.dari);
      u.searchParams.set("sampai", r.sampai);
    } else {
      u.searchParams.delete("dari");
      u.searchParams.delete("sampai");
    }
    window.history.replaceState(null, "", u.pathname + u.search + u.hash);
  };

  const terapkan = (d: string, s: string) => {
    const cek = periksaCustom(d, s, hariIni, b);
    if (cek) {
      setGalat(cek);
      return;
    }
    setGalat(null);
    mulai(async () => {
      const h = await angkaNomorCustomAction(numberId, d, s);
      if (h.ok && h.angka) {
        setCustom(h.angka);
        gantiUrl("custom", { dari: d, sampai: s });
      } else setGalat(h.pesan ?? t("Gagal memuat angka.", "Couldn't load the numbers."));
    });
  };

  // Tautan berisi ?periode=custom&dari=&sampai= (dibagikan / dimuat ulang): ambil angkanya sekali saat tampil.
  useEffect(() => {
    if (dimuat.current || periode !== "custom" || !tanggalSah(urlDari) || !tanggalSah(urlSampai)) return;
    dimuat.current = true;
    terapkan(urlDari, urlSampai);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const a: AngkaPeriode | null = periode === "custom" ? custom : tetap[periode];
  // Custom: rentangnya sudah tertulis di samping pemilih, judul kartu cukup "Pesan masuk".
  const label = periode === "custom" ? "" : LABEL_PERIODE[periode][b].toLowerCase();
  const ekor = (id: string, en: string) => (label ? t(`${id} ${label}`, `${en} · ${label}`) : t(id, en));
  const chat = a?.chat ?? null;
  const totalChat = chat ? chat.ai + chat.admin + chat.belum : 0;
  const dijawab = chat ? chat.ai + chat.admin : 0;
  const rasio = chat && totalChat > 0 ? Math.round((dijawab / totalChat) * 100) : null;
  const pembanding = a ? teksPembanding(periode, a, b) : "";

  return (
    <section aria-label={t("Statistik nomor ini", "Stats for this number")} className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <nav aria-label={t("Periode statistik", "Stats period")} className="-mx-4 overflow-x-auto px-4 [scrollbar-width:none] sm:mx-0 sm:px-0 [&::-webkit-scrollbar]:hidden">
          <ul data-tur="periode-nomor" className="inline-flex gap-1 rounded-xl border border-line bg-surface p-1">
            {[...PERIODE_TETAP, "custom" as const].map((p) => {
              const ya = p === periode;
              return (
                <li key={p}>
                  <button
                    type="button"
                    onClick={() => {
                      if (p === "custom") {
                        gantiUrl("custom", custom ? { dari: custom.dari, sampai: custom.sampai } : undefined);
                        return;
                      }
                      gantiUrl(p);
                    }}
                    aria-pressed={ya}
                    data-analitik={`Periode nomor: ${LABEL_PERIODE[p].id}`}
                    className={`inline-flex items-center gap-1.5 rounded-[10px] px-3.5 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors ${
                      ya ? "bg-ink text-ink-signal" : "text-muted hover:bg-subtle hover:text-fg"
                    }`}
                  >
                    {p === "custom" && <CalendarRange className="size-3.5" aria-hidden />}
                    {LABEL_PERIODE[p][b]}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
        {a && <p className="text-[12.5px] text-muted tabular-nums">{teksRentang(a, b)}</p>}
      </div>

      {periode === "custom" && (
        <form
          className="card flex flex-wrap items-end gap-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            terapkan(dari, sampai);
          }}
        >
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-muted">
            {t("Dari", "From")}
            <input type="date" value={dari} max={sampai || hariIni} onChange={(e) => setDari(e.target.value)} className="field h-10 py-1.5 text-[13.5px]" required />
          </label>
          <label className="flex flex-col gap-1 text-[12.5px] font-medium text-muted">
            {t("Sampai", "To")}
            <input type="date" value={sampai} min={dari} max={hariIni} onChange={(e) => setSampai(e.target.value)} className="field h-10 py-1.5 text-[13.5px]" required />
          </label>
          <button type="submit" disabled={tunggu} className="btn btn-primary h-10 min-h-0 px-4">
            {tunggu ? <Loader2 className="size-4 animate-spin" aria-hidden /> : t("Terapkan", "Apply")}
          </button>
          <p className="w-full text-[12px] text-muted sm:w-auto sm:flex-1">
            {galat ? (
              <span className="text-danger">{galat}</span>
            ) : (
              t(`Paling panjang ${MAKS_HARI_CUSTOM} hari.`, `Up to ${MAKS_HARI_CUSTOM} days.`)
            )}
          </p>
        </form>
      )}

      <div data-tur="stat-periode" className={`grid grid-cols-2 gap-3 transition-opacity sm:gap-4 xl:grid-cols-4 ${tunggu ? "opacity-60" : ""}`}>
        <KartuStat
          label={ekor("Pesan masuk", "Messages in")}
          nilai={a ? angka(a.masuk, b) : "—"}
          ikon={<MessageCircleMore className="size-4" aria-hidden />}
          delta={a ? <Delta kini={a.masuk} lalu={a.masukLalu} pembanding={pembanding} b={b} /> : undefined}
          keterangan={a ? undefined : t("Pilih rentang tanggal lalu Terapkan.", "Pick a date range, then Apply.")}
        >
          {a && <Sparkline nilai={a.deret.map((x) => x.masuk)} warna="var(--c-seri-masuk)" className="h-7 w-[calc(100%-6px)]" />}
        </KartuStat>
        <KartuStat
          label={ekor("Chat dijawab", "Chats answered")}
          nilai={a && chat ? angka(dijawab, b) : "—"}
          ikon={<Bot className="size-4" aria-hidden />}
          keterangan={
            !a
              ? undefined
              : !chat
                ? t(
                    `Histori chat hanya disimpan ${HARI_RIWAYAT_CHAT} hari terakhir. AI mengirim ${angka(a.dibalas)} balasan di periode ini.`,
                    `Chat history is kept for the last ${HARI_RIWAYAT_CHAT} days only. The AI sent ${angka(a.dibalas, b)} replies in this period.`,
                  )
                : totalChat === 0
                  ? t("Belum ada chat pelanggan", "No customer chats yet")
                  : t(
                      `dari ${angka(totalChat)} chat pelanggan (${rasio}%)${chat.belum ? ` · ${angka(chat.belum)} belum dijawab${chat.disaring ? `, ${angka(chat.disaring)} di antaranya spam/disaring` : ""}` : ""}`,
                      `of ${angka(totalChat, b)} customer chats (${rasio}%)${chat.belum ? ` · ${angka(chat.belum, b)} unanswered${chat.disaring ? `, ${angka(chat.disaring, b)} of them spam/filtered` : ""}` : ""}`,
                    )
          }
        >
          {chat && totalChat > 0 && (
            <div className="space-y-2">
              <Meter persen={rasio ?? 0} label={t("Persentase chat pelanggan yang sudah dijawab", "Share of customer chats answered")} />
              <p className="flex flex-wrap gap-1.5 text-[11.5px] font-semibold tabular-nums">
                <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent" title={t("Dijawab AI", "Answered by AI")}>
                  AI {angka(chat.ai, b)}
                </span>
                <span className="rounded-full bg-subtle px-2 py-0.5 text-muted" title={t("Hanya dijawab admin dari HP", "Answered only by an admin from the phone")}>
                  Admin {angka(chat.admin, b)}
                </span>
                <span
                  className={`rounded-full px-2 py-0.5 ${chat.belum - chat.disaring > 0 ? "bg-danger-soft text-danger" : "bg-subtle text-muted"}`}
                  title={t("Belum dijawab AI maupun admin di periode ini", "Not answered by AI or an admin in this period")}
                >
                  {t("Belum", "Unanswered")} {angka(chat.belum, b)}
                </span>
              </p>
            </div>
          )}
        </KartuStat>
        <KartuStat
          label={ekor("Pelanggan chat", "Customers chatting")}
          nilai={a && a.pelanggan !== null ? angka(a.pelanggan, b) : "—"}
          ikon={<Users className="size-4" aria-hidden />}
          keterangan={
            a && a.pelanggan === null
              ? t(`Histori chat hanya disimpan ${HARI_RIWAYAT_CHAT} hari terakhir.`, `Chat history is kept for the last ${HARI_RIWAYAT_CHAT} days only.`)
              : t(
                  `${angka(pelangganTotal)} pelanggan · ${angka(masukTotal)} pesan sepanjang waktu`,
                  `${angka(pelangganTotal, b)} customers · ${angka(masukTotal, b)} messages all time`,
                )
          }
        />
        <KartuStat
          label={ekor("Prospek", "Prospects")}
          nilai={a ? angka(a.prospek.hot + a.prospek.warm, b) : "—"}
          ikon={<Flame className="size-4" aria-hidden />}
          keterangan={a ? t("Hot + warm prospek, dinilai AI dari isi chat.", "Hot + warm prospects, rated by AI from the chat.") : undefined}
        >
          {a && (
            <p className="flex flex-wrap gap-1.5 text-[11.5px] font-semibold tabular-nums">
              <span className="rounded-full bg-danger-soft px-2 py-0.5 text-danger">Hot {angka(a.prospek.hot, b)}</span>
              <span className="rounded-full bg-warning-soft px-2 py-0.5 text-warning">Warm {angka(a.prospek.warm, b)}</span>
              <span className="rounded-full bg-accent-soft px-2 py-0.5 text-accent">Cold {angka(a.prospek.cold, b)}</span>
            </p>
          )}
        </KartuStat>
      </div>
    </section>
  );
}

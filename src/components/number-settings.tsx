"use client";

import { useActionState, useOptimistic, useState, useTransition } from "react";
import { ArrowLeftRight, ArrowRight, ChevronDown, Filter, Info, Settings2, ShieldCheck, Trash2 } from "lucide-react";
import { hapusNomorAction, setBotAktifAction, setSaringProspekAction, setSaringSpamAction, setSinkronAaAction, setSinkronAction, setSinkronCgAction, ubahNomorAction } from "@/app/actions";
import { angka } from "@/lib/format";
import type { StatusMl } from "@/lib/prospek";
import { useBahasa } from "./bahasa";
import { InstruksiNomor } from "./instruksi-nomor";
import { LencanaSesi } from "./connection-card";
import Link from "./link";
import { bukaTabNomor } from "./tab-nomor";
import { Pesan, Saklar, SubmitButton, TombolKonfirmasi } from "./ui";
import { useSesiNomor } from "./wa-status";

export function LencanaTerhubung({ id }: { id: number }) {
  return <LencanaSesi status={useSesiNomor(id)?.status} />;
}

/**
 * Saklar utama AI nomor ini. Aturan pakai: saklar terkunci sampai kedua syarat terpenuhi (Informasi Usaha terisi &
 * langganan/kuota AI aktif), lalu otomatis menyala begitu keduanya beres.
 */
export function SaklarBot({
  id,
  aktif: awal,
  label,
  adaKnowledge = true,
  adaKuota = true,
}: {
  id: number;
  aktif: boolean;
  label: string;
  adaKnowledge?: boolean;
  adaKuota?: boolean;
}) {
  const [aktif, setAktif] = useOptimistic(awal);
  const [galat, setGalat] = useState<string | null>(null);
  const [, mulai] = useTransition();
  const { t } = useBahasa();
  const siap = adaKnowledge && adaKuota;
  const keterangan = !adaKnowledge && !adaKuota
    ? t("Otomatis menyala setelah langganan aktif & Informasi Usaha diisi", "Turns on automatically once plan is active & Business Info is added")
    : !adaKnowledge
      ? t("Belum bisa aktif: Informasi Usaha kosong", "Can't turn on yet: no Business Info")
      : !adaKuota
        ? t("Belum bisa aktif: paket langganan belum aktif", "Can't turn on yet: no active subscription")
        : aktif
          ? t("AI membalas chat masuk", "AI replies to incoming chats")
          : t("AI tidak membalas", "AI doesn't reply");
  return (
    <div className="w-full">
      <label data-analitik-privat className="flex w-full items-center justify-between gap-4">
        <span className="text-[13px] leading-tight">
          <span className="block font-semibold text-fg">{t("Balasan otomatis", "Auto-reply")}</span>
          <span className={`block text-xs ${siap ? "text-muted" : "text-warning"}`}>{keterangan}</span>
        </span>
        <Saklar
          aktif={aktif && siap}
          disabled={!siap}
          label={t(`Balasan otomatis ${label}`, `Auto-reply for ${label}`)}
          analitik="Saklar balasan otomatis"
          onUbah={(v) =>
            mulai(async () => {
              setGalat(null);
              setAktif(v);
              const h = await setBotAktifAction(id, v);
              if (!h.ok) setGalat(h.pesan ?? null);
            })
          }
        />
      </label>
      {!siap && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
          {!adaKnowledge && (
            <button type="button" onClick={() => bukaTabNomor("knowledge")} className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">
              {t("Isi Informasi Usaha", "Add Business Info")}
              <ArrowRight className="size-3.5" aria-hidden />
            </button>
          )}
          {!adaKuota && (
            <Link href="/langganan" className="inline-flex items-center gap-1 text-[12px] font-semibold text-accent hover:underline">
              {t("Pilih paket langganan", "Choose a plan")}
              <ArrowRight className="size-3.5" aria-hidden />
            </Link>
          )}
        </div>
      )}
      {galat && <p className="mt-1.5 text-[12px] font-semibold text-danger">{galat}</p>}
    </div>
  );
}

function DetailInfo({ label, children }: { label: string; children: string }) {
  const [buka, setBuka] = useState(false);
  return (
    <div className="pt-0.5">
      <button
        type="button"
        aria-expanded={buka}
        onClick={() => setBuka((v) => !v)}
        className="inline-flex items-center gap-1.5 text-[12px] font-semibold text-muted transition-colors hover:text-fg"
      >
        <Info className="size-3.5 shrink-0" aria-hidden />
        <span>{label}</span>
        <ChevronDown className={`size-3.5 shrink-0 transition-transform ${buka ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {buka && <p className="hint mt-2 rounded-lg border border-line bg-surface px-3 py-2.5 leading-relaxed">{children}</p>}
    </div>
  );
}

function SaklarSpam({ id, aktif: awal }: { id: number; aktif: boolean }) {
  const [aktif, setAktif] = useOptimistic(awal);
  const [, mulai] = useTransition();
  const { t } = useBahasa();
  return (
    <section className="card flex flex-col justify-between gap-3 p-5">
      <div className="flex items-start justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-fg">
            <ShieldCheck className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[14px] font-bold tracking-tight text-fg">{t("Abaikan spam & promosi judi", "Ignore spam & gambling promos")}</h3>
              <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-muted">{t("Tersimpan otomatis", "Auto-saved")}</span>
            </div>
            <p className="mt-1 text-[12.5px] leading-snug text-muted">
              {aktif ? t("AI tidak membalas spam yang jelas", "AI doesn't reply to obvious spam") : t("Semua pesan dibalas AI, termasuk spam", "AI replies to every message, spam included")}
            </p>
          </div>
        </div>
        <Saklar
          aktif={aktif}
          label={t("Abaikan spam dan promosi judi", "Ignore spam and gambling promos")}
          onUbah={(v) =>
            mulai(async () => {
              setAktif(v);
              await setSaringSpamAction(id, v);
            })
          }
        />
      </div>
      <DetailInfo label={t("Cara kerja penyaring spam", "How spam filtering works")}>
        {t(
          "Promosi judi online dikenali dari pola katanya; spam lain (promosi yang tidak diminta, penipuan, ajakan asusila) dinilai AI. Bila ragu, AI tetap membalas. Chat yang pernah Anda balas sendiri tidak pernah disaring. Pesan spam tetap tercatat di histori dengan tanda \"Spam\", dan bisa Anda tandai \"Bukan spam\".",
          "Online gambling promos are recognized by their wording; other spam (unsolicited promos, scams, indecent offers) is judged by AI. When in doubt, AI still replies. Chats you've replied to yourself are never filtered. Spam stays in the history with a \"Spam\" tag, and you can mark it \"Not spam\".",
        )}
      </DetailInfo>
    </section>
  );
}

/** Angka ringkas ML untuk pemilik: tahap belajar dan hasil yang terukur (bukan klaim). */
function RingkasMl({ ml }: { ml: StatusMl }) {
  const { b, t } = useBahasa();
  const akurasiAudit = ml.diaudit >= 10 ? Math.round((ml.audit_benar / ml.diaudit) * 100) : null;
  const butir = [
    { label: t("Tahap", "Stage"), nilai: ml.aktif ? t("Aktif", "Active") : t("Magang", "Training") },
    { label: t("Pengalaman", "Experience"), nilai: angka(ml.pengalaman, b) },
    { label: t("AI dihemat", "AI calls saved"), nilai: angka(ml.dihemat, b) },
    { label: t("Akurasi", "Accuracy"), nilai: akurasiAudit !== null ? `${akurasiAudit}%` : ml.presisi !== null ? `${Math.round(ml.presisi * 100)}%` : "–" },
  ];
  return (
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {butir.map((x) => (
        <div key={x.label} className="rounded-lg border border-line bg-subtle/60 px-3 py-2">
          <dt className="text-[11px] text-muted">{x.label}</dt>
          <dd className="text-[13.5px] font-bold tabular-nums text-fg">{x.nilai}</dd>
        </div>
      ))}
    </dl>
  );
}

function SaklarProspek({ id, aktif: awal, ml }: { id: number; aktif: boolean; ml: StatusMl }) {
  const [aktif, setAktif] = useOptimistic(awal);
  const [, mulai] = useTransition();
  const { t } = useBahasa();
  return (
    <section className="card flex flex-col justify-between gap-3 p-5">
      <div className="space-y-3">
        <div className="flex items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-subtle text-fg">
              <Filter className="size-4" aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-[14px] font-bold tracking-tight text-fg">{t("Saring yang bukan prospek", "Filter out non-leads")}</h3>
                <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium text-muted">{t("Tersimpan otomatis", "Auto-saved")}</span>
              </div>
              <p className="mt-1 text-[12.5px] leading-snug text-muted">
                {aktif
                  ? t("Chat iseng & bot tidak dilayani terus-menerus", "Idle chatter & bots aren't served endlessly")
                  : t("Semua chat dilayani AI tanpa penyaringan", "AI serves every chat without filtering")}
              </p>
            </div>
          </div>
          <Saklar
            aktif={aktif}
            label={t("Saring yang bukan prospek", "Filter out non-leads")}
            onUbah={(v) =>
              mulai(async () => {
                setAktif(v);
                await setSaringProspekAction(id, v);
              })
            }
          />
        </div>
        {aktif && <RingkasMl ml={ml} />}
      </div>
      <DetailInfo label={t("Cara kerja penyaring prospek", "How lead filtering works")}>
        {t(
          "AI menilai setiap pesan. Pelanggan yang bertanya, memesan, atau komplain dilayani tanpa batas. Setelah 3 pesan beruntun yang jelas di luar urusan usaha, chat dibisukan; chat bot/auto-reply dibisukan 6 jam. Machine learning di server belajar sendiri dari setiap penilaian dan hasilnya. Selama tahap magang ia hanya mengamati. Setelah lolos ujian malam, ia mulai menghemat panggilan AI. Chat yang pernah Anda balas sendiri tidak pernah disaring, dan chat yang dibisukan tetap tercatat di histori.",
          "AI judges every message. Customers who ask, order, or complain are always served. After 3 messages in a row that are clearly unrelated to your business, the chat is muted; bot/auto-reply chats are muted for 6 hours. Machine learning on the server learns on its own from every judgment and its outcome. While in training it only observes. Once it passes the nightly test, it starts saving AI calls. Chats you've replied to yourself are never filtered, and muted chats still appear in the history.",
        )}
      </DetailInfo>
    </section>
  );
}

const SINKRON = {
  ss: {
    judul: "Data Suka Shawarma otomatis",
    info: "Menu, harga, promo & outlet dari database kasir. Diperbarui sendiri setiap kali ada perubahan.",
    belumSiap: "Belum dikonfigurasi di server (SINKRON_SS_*).",
    aksi: setSinkronAction,
  },
  cg: {
    judul: "Data ChatGerCep otomatis",
    info: "Paket, harga, kuota, free trial, metode bayar yang aktif, komisi afiliasi & fitur dari sistem ini. Diperbarui sendiri setiap kali admin mengubahnya. Khusus admin: pemilik nomor tidak melihat dokumen ini.",
    belumSiap: "",
    aksi: setSinkronCgAction,
  },
  aa: {
    judul: "Data akbaralatas.com otomatis",
    info: "Produk, harga, link landing page, promo, cara beli, kebijakan refund & FAQ dari akbaralatas.com. Diperbarui sendiri setiap kali admin akbaralatas mengubah data, plus pengecekan tiap jam.",
    belumSiap: "",
    aksi: setSinkronAaAction,
  },
} as const;

/** Knowledge otomatis khusus admin: data kasir Suka Shawarma (`ss`), data sistem ChatGerCep sendiri (`cg`), atau data toko akbaralatas.com (`aa`). */
export function SaklarSinkron({ jenis, id, aktif: awal, siap, keterangan }: { jenis: keyof typeof SINKRON; id: number; aktif: boolean; siap: boolean; keterangan: string }) {
  const j = SINKRON[jenis];
  const [aktif, setAktif] = useOptimistic(awal);
  const [galat, setGalat] = useState<string | null>(null);
  const [menunggu, mulai] = useTransition();
  return (
    <section className="card px-5 py-4">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="text-[15px] font-bold tracking-tight">{j.judul}</h2>
          <p className="hint mt-0.5">{j.info}</p>
        </div>
        <Saklar
          aktif={aktif}
          disabled={!siap || menunggu}
          label={j.judul}
          onUbah={(v) =>
            mulai(async () => {
              setAktif(v);
              setGalat(null);
              const h = await j.aksi(id, v);
              if (!h.ok) setGalat(h.pesan ?? "Gagal.");
            })
          }
        />
      </div>
      <p className="hint mt-2">{!siap ? j.belumSiap : menunggu ? "Mengambil data…" : (galat ?? keterangan)}</p>
    </section>
  );
}

export function NumberSettings({
  id,
  label,
  instruksi,
  tungguDetik,
  tungguBacaDetik,
  jedaDetik,
  saringSpam,
  saringProspek,
  ml,
  spamBoleh = true,
  mlBoleh = true,
}: {
  id: number;
  label: string;
  instruksi: string;
  tungguDetik: number;
  tungguBacaDetik: number;
  jedaDetik: number;
  saringSpam: boolean;
  saringProspek: boolean;
  ml: StatusMl;
  /** Mesin self-host: fitur `spam` / `ml` dibuka lisensi (pusat: selalu true). Ditutup = sakelarnya tidak tampil. */
  spamBoleh?: boolean;
  mlBoleh?: boolean;
}) {
  const [hasil, aksi] = useActionState(ubahNomorAction, null);
  const { t } = useBahasa();
  // Tampilkan dalam menit bila pas kelipatan 60 (mis. 1800 -> 30 menit), selain itu dalam detik.
  const [satuanJeda, setSatuanJeda] = useState<"detik" | "menit">(jedaDetik % 60 === 0 ? "menit" : "detik");
  const jedaAwal = jedaDetik % 60 === 0 ? jedaDetik / 60 : jedaDetik;
  return (
    <div className="space-y-5">
      <section className="card">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-fg">
              <Settings2 className="size-4" aria-hidden />
            </span>
            <div>
              <h2 className="text-[15px] font-bold tracking-tight text-fg">{t("Pengaturan nomor", "Number settings")}</h2>
              <p className="text-[12px] text-muted">
                {t("Atur nama nomor, jeda serah-terima dengan admin, dan gaya bicara AI.", "Configure number name, human handover timing, and AI instructions.")}
              </p>
            </div>
          </div>
        </div>
        <form action={aksi}>
          <input type="hidden" name="id" value={id} />
          <div className="grid grid-cols-1 divide-y divide-line lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className="space-y-5 p-5 lg:col-span-5">
              <div>
                <label htmlFor="label" className="label">
                  {t("Nama", "Name")}
                </label>
                <input id="label" name="label" required maxLength={60} defaultValue={label} className="field" />
              </div>

              <fieldset className="space-y-3.5 rounded-xl border border-line bg-subtle/50 p-4">
                <legend className="float-left mb-1 flex w-full items-center gap-1.5 text-[13px] font-bold text-fg">
                  <ArrowLeftRight className="size-3.5 shrink-0 text-accent" aria-hidden />
                  <span>{t("Serah-terima manusia dan AI", "Human & AI handover")}</span>
                </legend>
                <div className="clear-both flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <label htmlFor="tunggu_detik" className="text-[13px] leading-snug text-fg">
                    {t("AI menjawab bila pesan belum dibuka manusia dalam", "AI replies if no human has opened the message within")}
                  </label>
                  <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-muted">
                    <input id="tunggu_detik" name="tunggu_detik" type="number" required min={2} max={120} step={1} defaultValue={tungguDetik} className="field h-9 w-20 px-2 py-0 text-center tabular-nums" />
                    {t("detik", "sec")}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 border-t border-line/70 pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <label htmlFor="tunggu_baca_detik" className="text-[13px] leading-snug text-fg">
                    {t("Chat dibuka di HP tapi tidak dibalas: AI ambil alih setelah", "Opened on phone but unanswered: AI takes over after")}
                  </label>
                  <span className="flex shrink-0 items-center gap-1.5 text-[12.5px] text-muted">
                    <input
                      id="tunggu_baca_detik"
                      name="tunggu_baca_detik"
                      type="number"
                      required
                      min={2}
                      max={600}
                      step={1}
                      defaultValue={tungguBacaDetik}
                      className="field h-9 w-20 px-2 py-0 text-center tabular-nums"
                    />
                    {t("detik", "sec")}
                  </span>
                </div>
                <div className="flex flex-col gap-1.5 border-t border-line/70 pt-3 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                  <label htmlFor="jeda_nilai" className="text-[13px] leading-snug text-fg">
                    {t("Setelah manusia membalas, AI diam di chat itu selama", "After a human replies, AI stays quiet for")}
                  </label>
                  <span className="flex shrink-0 items-center gap-1.5">
                    <input
                      id="jeda_nilai"
                      name="jeda_nilai"
                      type="number"
                      required
                      min={0}
                      max={satuanJeda === "detik" ? 86_400 : 1440}
                      step={1}
                      defaultValue={jedaAwal}
                      className="field h-9 w-20 px-2 py-0 text-center tabular-nums"
                    />
                    <input type="hidden" name="jeda_satuan" value={satuanJeda} />
                    <span role="radiogroup" aria-label={t("Satuan lama AI diam", "Unit for how long AI stays quiet")} className="inline-flex rounded-xl border border-line-strong bg-surface p-0.5">
                      {(["detik", "menit"] as const).map((u) => (
                        <button
                          key={u}
                          type="button"
                          role="radio"
                          aria-checked={satuanJeda === u}
                          onClick={() => setSatuanJeda(u)}
                          className={`min-h-8 rounded-[0.55rem] px-2.5 text-[12.5px] font-semibold transition-colors ${satuanJeda === u ? "bg-accent text-on-accent" : "text-muted hover:text-fg"}`}
                        >
                          {u === "detik" ? t("detik", "sec") : t("menit", "min")}
                        </button>
                      ))}
                    </span>
                  </span>
                </div>
                <DetailInfo label={t("Detail cara kerja serah-terima", "How handover works")}>
                  {t(
                    "Begitu chat dibuka di HP, AI langsung menahan diri; tidak jadi dibalas, AI mengambil alih. WhatsApp tidak memberi tahu saat Anda mengetik, jadi tandanya adalah pesan terbaca di HP — \"Laporan dibaca\" di WhatsApp nomor ini harus aktif. Lama AI diam bisa diisi dalam detik atau menit (maks 24 jam); isi 0 bila AI hanya perlu mundur untuk pesan itu saja. Pesan pelanggan yang masuk selagi AI diam dan tidak Anda balas tetap dijawab AI begitu waktunya habis.",
                    "As soon as a chat is opened on the phone, AI holds back; if nobody replies, AI takes over. WhatsApp doesn't signal when you're typing, so the cue is the message being read on the phone — \"Read receipts\" must be on in this number's WhatsApp. The quiet period can be set in seconds or minutes (max 24 hours); enter 0 if AI only needs to step back for that one message. Customer messages that arrive while AI is quiet and that you don't answer are still answered by AI once the time is up.",
                  )}
                </DetailInfo>
              </fieldset>
            </div>

            <div className="p-5 lg:col-span-7">
              <InstruksiNomor awal={instruksi} />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-2xl border-t border-line bg-subtle/40 px-5 py-3.5">
            <div className="min-w-0">
              {hasil?.pesan ? (
                <Pesan ok={!!hasil.ok}>{hasil.pesan}</Pesan>
              ) : (
                <p className="text-[12px] text-muted">
                  {t("Simpan untuk menerapkan perubahan nama, waktu serah-terima, dan instruksi.", "Save to apply changes to name, handover timing, and instructions.")}
                </p>
              )}
            </div>
            <SubmitButton>{t("Simpan perubahan", "Save changes")}</SubmitButton>
          </div>
        </form>
      </section>

      {(mlBoleh || spamBoleh) && (
        <div className={`grid grid-cols-1 gap-5 ${mlBoleh && spamBoleh ? "lg:grid-cols-2" : ""}`}>
          {mlBoleh && <SaklarProspek id={id} aktif={saringProspek} ml={ml} />}
          {spamBoleh && <SaklarSpam id={id} aktif={saringSpam} />}
        </div>
      )}
    </div>
  );
}

export function HapusNomor({ id }: { id: number }) {
  const { t } = useBahasa();
  return (
    <div className="card flex flex-wrap items-center justify-between gap-4 border-danger/25 px-5 py-4">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-xl bg-danger-soft text-danger">
          <Trash2 className="size-4" aria-hidden />
        </span>
        <div>
          <p className="text-[13.5px] font-semibold text-fg">{t("Hapus nomor ini", "Delete this number")}</p>
          <p className="hint mt-0.5">
            {t(
              "Koneksi WhatsApp-nya diputus dan seluruh Informasi Usaha-nya terhapus. Tidak bisa dikembalikan.",
              "Its WhatsApp connection is cut and all of its Business Info is deleted. This can't be undone.",
            )}
          </p>
        </div>
      </div>
      <TombolKonfirmasi
        label={t("Hapus nomor", "Delete number")}
        tanya={t("Hapus nomor beserta Informasi Usaha-nya?", "Delete the number and its Business Info?")}
        ya={t("Ya, hapus", "Yes, delete")}
        aksi={() => hapusNomorAction(id)}
        ikon={<Trash2 className="size-4" aria-hidden />}
      />
    </div>
  );
}

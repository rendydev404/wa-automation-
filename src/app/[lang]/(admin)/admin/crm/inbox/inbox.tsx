"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, Check, CheckCheck, CircleAlert, Clock, FileText, Inbox as IkonInbox, Loader2, Send, UserRound } from "lucide-react";
import { crmWaBalasAction, crmWaDibacaAction } from "@/app/actions-crm-wa";
import { type ChatCrm, type DataInbox, type PesanCrm, JENDELA_DETIK, MAKS_BALASAN, jendelaBuka } from "@/lib/crm-wa-def";
import { formatNomor, jamWib, kunciHariWib, tanggal, waktuSingkatWib } from "@/lib/format";

/** Penyegaran saat tab terlihat. Server menjawab 204 tanpa query chat selama tidak ada yang berubah. */
const SEGARKAN_MS = 5_000;

export function Inbox({ awal, tersambung, pindah, cs }: { awal: DataInbox; tersambung: boolean; pindah: boolean; cs: string | null }) {
  const router = useRouter();
  const [data, setData] = useState(awal);
  const [pilih, setPilih] = useState<number | null>(awal.buka?.id ?? null);
  const [memuat, setMemuat] = useState(false);
  const versi = useRef(awal.versi);
  const aktif = useRef<number | null>(awal.buka?.id ?? null);

  const ambil = useCallback(async (paksa: boolean) => {
    const id = aktif.current;
    const r = await fetch(`/api/admin/crm-wa?v=${paksa ? "" : encodeURIComponent(versi.current)}${id ? `&chat=${id}` : ""}`).catch(() => null);
    if (!r || r.status !== 200 || aktif.current !== id) return;
    const d = (await r.json()) as DataInbox;
    if (aktif.current !== id) return;
    versi.current = d.versi;
    setData(d);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void ambil(false);
    }, SEGARKAN_MS);
    return () => clearInterval(t);
  }, [ambil]);

  // Tombol kembali peramban / HP: kembali ke daftar chat.
  useEffect(() => {
    const f = () => {
      const n = Number(new URL(location.href).searchParams.get("chat")) || null;
      aktif.current = n;
      setPilih(n);
      void ambil(true);
    };
    window.addEventListener("popstate", f);
    return () => window.removeEventListener("popstate", f);
  }, [ambil]);

  const buka = data.buka && data.buka.id === pilih ? data.buka : null;
  const belumDibaca = buka?.belum ?? 0;
  useEffect(() => {
    if (pilih && belumDibaca > 0 && document.visibilityState === "visible") void crmWaDibacaAction(pilih).then(() => {
        void ambil(false);
        router.refresh(); // angka belum dibaca di tab Inbox dihitung server
      });
  }, [pilih, belumDibaca, ambil, router]);

  const bukaChat = async (id: number | null) => {
    aktif.current = id;
    setPilih(id);
    window.history.pushState(null, "", id ? `/admin/crm/inbox?chat=${id}` : "/admin/crm/inbox");
    setMemuat(true);
    await ambil(true);
    setMemuat(false);
  };

  if (!data.chat.length)
    return (
      <section className="card px-5 py-16 text-center">
        <IkonInbox className="mx-auto size-9 text-faint" aria-hidden />
        <h2 className="mt-3 text-[16px] font-semibold">{tersambung ? "Belum ada chat" : "WhatsApp resmi belum disambungkan"}</h2>
        <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">
          {tersambung ? "Nyalakan sapaan otomatis di tab WhatsApp resmi. Chat pemilik akun akan muncul di sini." : "Sambungkan nomor Official SendWia dulu supaya balasan pemilik akun masuk ke sini."}
        </p>
        <Link href="/admin/crm/resmi" prefetch={false} className="btn btn-primary mt-5">
          {tersambung ? "Atur sapaan otomatis" : "Sambungkan"}
        </Link>
      </section>
    );

  return (
    // HP: chat yang dibuka memenuhi layar (di atas menu bawah), supaya kotak balasan selalu terlihat.
    <section
      data-analitik-privat
      className={`card grid grid-rows-[minmax(0,1fr)] overflow-hidden lg:h-[calc(100dvh-17rem)] lg:min-h-[560px] lg:grid-cols-[340px_minmax(0,1fr)] ${pilih ? "max-lg:fixed max-lg:inset-0 max-lg:z-50 max-lg:h-dvh max-lg:rounded-none max-lg:border-0" : ""}`}
    >
      <ul aria-label="Daftar chat" className={`min-h-0 divide-y divide-line overflow-y-auto lg:border-r lg:border-line ${pilih ? "max-lg:hidden" : ""}`}>
        {data.chat.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => void bukaChat(c.id)}
              aria-current={pilih === c.id ? "true" : undefined}
              className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors ${pilih === c.id ? "bg-accent-soft" : "hover:bg-subtle"}`}
            >
              <Huruf c={c} />
              <span className="min-w-0 flex-1">
                <span className="flex items-baseline gap-2">
                  <span className={`min-w-0 flex-1 truncate text-[14px] ${c.belum ? "font-bold" : "font-semibold"}`}>{namaChat(c)}</span>
                  <span className={`shrink-0 text-[11.5px] tabular-nums ${c.belum ? "font-semibold text-accent" : "text-faint"}`}>{waktuSingkatWib(c.terakhirPada, data.kini)}</span>
                </span>
                <span className="mt-0.5 flex items-center gap-2">
                  <span className={`min-w-0 flex-1 truncate text-[12.5px] ${c.belum ? "text-fg" : "text-muted"}`}>
                    {c.terakhirMasuk ? "" : "Kita: "}
                    {c.terakhirTeks}
                  </span>
                  {c.belum > 0 && <span className="grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-[var(--c-on-accent)] tabular-nums">{c.belum}</span>}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <div className={`flex min-h-0 min-w-0 flex-col ${pilih ? "" : "max-lg:hidden"}`}>
        {buka && data.pesan ? (
          <Percakapan key={buka.id} c={buka} pesan={data.pesan} kini={data.kini} tersambung={tersambung} petunjuk={pindah ? `Pelanggan sudah diarahkan ke ${cs ?? "nomor CS"}. Anda tetap bisa membalas dari sini.` : "AI menjawab chat ini. Kalau Anda membalas, AI diam dulu 30 menit."} kembali={() => void bukaChat(null)} segarkan={() => ambil(true)} />
        ) : (
          <div className="grid flex-1 place-items-center p-6 text-center text-[13px] text-muted">
            {memuat ? (
              <Loader2 className="size-5 animate-spin" aria-label="Memuat" />
            ) : pilih ? (
              <span>
                Chat tidak ditemukan.{" "}
                <button type="button" onClick={() => void bukaChat(null)} className="font-semibold text-accent hover:underline">
                  Kembali ke daftar
                </button>
              </span>
            ) : (
              "Pilih chat di sebelah kiri."
            )}
          </div>
        )}
      </div>
    </section>
  );
}

const namaChat = (c: ChatCrm) => c.nama || formatNomor(c.telepon);

function Huruf({ c }: { c: ChatCrm }) {
  return <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-ink text-[13px] font-bold text-ink-signal uppercase">{namaChat(c).replace(/^\+/, "").charAt(0)}</span>;
}

function Percakapan({ c, pesan, kini, tersambung, petunjuk, kembali, segarkan }: { c: ChatCrm; pesan: PesanCrm[]; kini: number; tersambung: boolean; petunjuk: string; kembali: () => void; segarkan: () => Promise<void> }) {
  const [teks, setTeks] = useState("");
  const [galat, setGalat] = useState("");
  const [sedang, setSedang] = useState(false);
  const gulir = useRef<HTMLDivElement>(null);
  const kunci = useRef<string | null>(null);
  const akhir = pesan.at(-1)?.id;
  useEffect(() => {
    const el = gulir.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [akhir]);

  const buka = jendelaBuka(c.masukPada, kini);
  const sisaJam = c.masukPada ? Math.max(1, Math.ceil((c.masukPada + JENDELA_DETIK - kini) / 3600)) : 0;

  async function kirim() {
    if (!teks.trim() || sedang) return;
    setSedang(true);
    setGalat("");
    kunci.current ??= crypto.randomUUID();
    try {
      const r = await crmWaBalasAction(c.id, teks, kunci.current);
      kunci.current = null; // server sudah menjawab: kiriman berikutnya pesan baru
      if (r.ok) setTeks("");
      else setGalat(r.pesan ?? "Gagal dikirim.");
    } catch {
      setGalat("Koneksi terputus. Tekan kirim lagi, pesan tidak akan dobel.");
    }
    await segarkan();
    setSedang(false);
  }

  return (
    <>
      <header className="flex items-center gap-3 border-b border-line px-3 py-3 sm:px-5">
        <button type="button" onClick={kembali} aria-label="Kembali ke daftar chat" className="-mr-1 grid size-10 shrink-0 place-items-center rounded-lg text-muted hover:bg-subtle lg:hidden">
          <ArrowLeft className="size-5" aria-hidden />
        </button>
        <Huruf c={c} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-[15px] font-semibold">{namaChat(c)}</h2>
          <p className="truncate text-[12.5px] text-muted tabular-nums">{formatNomor(c.telepon)}</p>
        </div>
        {c.userId && (
          <Link href={`/admin/pengguna/${c.userId}`} prefetch={false} aria-label="Lihat akun" className="btn btn-ghost max-sm:w-10 max-sm:px-0">
            <UserRound className="size-4" aria-hidden /> <span className="max-sm:hidden">Lihat akun</span>
          </Link>
        )}
      </header>

      <div ref={gulir} className="min-h-0 flex-1 space-y-2 overflow-y-auto bg-subtle/50 px-3 py-4 sm:px-5">
        {pesan.map((p, i) => {
          const hariBaru = i === 0 || kunciHariWib(pesan[i - 1].pada) !== kunciHariWib(p.pada);
          return (
            <div key={p.id}>
              {hariBaru && <p className="my-3 text-center text-[11.5px] font-medium text-muted">{tanggal(p.pada)}</p>}
              <Gelembung p={p} />
            </div>
          );
        })}
      </div>

      <footer className="border-t border-line px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-5 sm:py-4">
        {galat && (
          <p role="alert" className="mb-2 flex items-start gap-2 text-[12.5px] text-danger">
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden /> {galat}
          </p>
        )}
        {!tersambung || c.berhenti || !buka ? (
          <p className="flex items-start gap-2 rounded-xl bg-warning-soft px-3.5 py-3 text-[13px] text-warning">
            <Clock className="mt-0.5 size-4 shrink-0" aria-hidden />
            {!tersambung
              ? "WhatsApp resmi sedang tidak tersambung. Buka tab WhatsApp resmi."
              : c.berhenti
                ? "Pelanggan membalas STOP, jadi tidak bisa dikirimi pesan."
                : c.masukPada
                  ? "Sudah lewat 24 jam sejak pelanggan terakhir chat, jadi belum bisa dibalas sampai mereka chat lagi."
                  : "Menunggu balasan pelanggan. Begitu dibalas, ChatGerCep melanjutkan, dan Anda juga bisa ikut membalas."}
          </p>
        ) : (
          <>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void kirim();
              }}
              className="flex items-end gap-2"
            >
              <label htmlFor="balasan-crm" className="sr-only">
                Tulis balasan
              </label>
              <textarea
                id="balasan-crm"
                value={teks}
                onChange={(e) => setTeks(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && matchMedia("(hover: hover)").matches) {
                    e.preventDefault();
                    void kirim();
                  }
                }}
                maxLength={MAKS_BALASAN}
                rows={Math.min(5, Math.max(1, teks.split("\n").length))}
                placeholder="Tulis balasan…"
                className="field min-h-11 flex-1 resize-none"
              />
              <button type="submit" disabled={!teks.trim() || sedang} data-analitik="CRM: balas Inbox" aria-label="Kirim balasan" className="btn btn-primary h-11 w-11 shrink-0 px-0 sm:w-auto sm:px-4">
                {sedang ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />}
                <span className="max-sm:hidden">Kirim</span>
              </button>
            </form>
            <p className="mt-2 text-[12px] text-muted">{petunjuk} Bisa dibalas sekitar {sisaJam} jam lagi.</p>
          </>
        )}
      </footer>
    </>
  );
}

function Gelembung({ p }: { p: PesanCrm }) {
  const gambar = p.mediaUrl && (p.jenis === "image" || p.jenis === "sticker");
  return (
    <div className={`flex ${p.masuk ? "justify-start" : "justify-end"}`}>
      <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[13.5px] shadow-card sm:max-w-[70%] ${p.masuk ? "rounded-tl-md bg-surface" : p.status === "gagal" ? "rounded-tr-md bg-danger-soft" : "rounded-tr-md bg-success-soft"}`}>
        {p.mediaUrl && (
          <a href={p.mediaUrl} target="_blank" rel="noopener noreferrer" className="mb-1.5 flex items-center gap-2 font-semibold text-accent hover:underline">
            {gambar ? (
              // eslint-disable-next-line @next/next/no-img-element -- berkas sementara di penyimpanan SendWia, bukan aset kita
              <img src={p.mediaUrl} alt="Foto dari pelanggan" loading="lazy" referrerPolicy="no-referrer" className="max-h-60 rounded-xl" />
            ) : (
              <>
                <FileText className="size-4" aria-hidden /> Buka {p.jenis === "video" ? "video" : p.jenis === "audio" ? "pesan suara" : "dokumen"}
              </>
            )}
          </a>
        )}
        {(p.teks || !p.mediaUrl) && <p className="break-words whitespace-pre-wrap">{p.teks || `[${p.jenis}]`}</p>}
        <p className="mt-1 flex items-center justify-end gap-1.5 text-[11px] text-muted tabular-nums">
          {!p.masuk && (p.oleh || p.otomatis) && <span className="truncate">{p.oleh ? p.oleh.split(/\s+/)[0] : p.jenis === "template" || /wa\.me\//.test(p.teks) ? "Otomatis" : "AI"}</span>}
          {!p.masuk && !!p.biaya && <span>Rp{p.biaya.toLocaleString("id-ID")}</span>}
          <span>{jamWib(p.pada)}</span>
          {!p.masuk && <Tanda status={p.status} />}
        </p>
        {p.status === "gagal" && p.galat && <p className="mt-1 text-[12px] text-danger">{p.galat}</p>}
      </div>
    </div>
  );
}

function Tanda({ status }: { status: PesanCrm["status"] }) {
  if (status === "mengirim") return <Clock className="size-3.5" aria-label="Mengirim" />;
  if (status === "gagal") return <CircleAlert className="size-3.5 text-danger" aria-label="Gagal" />;
  if (status === "terkirim") return <Check className="size-3.5" aria-label="Terkirim" />;
  return <CheckCheck className={`size-3.5 ${status === "dibaca" ? "text-[#0a84d6]" : ""}`} aria-label={status === "dibaca" ? "Dibaca" : "Sampai"} />;
}

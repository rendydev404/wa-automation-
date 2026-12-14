import { type ReactNode, Suspense } from "react";
import { Lock } from "lucide-react";
import type { FiturApi } from "@/lib/api-def";
import { fiturBoleh } from "@/lib/mesin/lisensi";
import Link from "@/components/link";
import { notFound } from "next/navigation";
import { BookOpenText, Bot, ChevronRight, FileText, FlaskConical, Funnel, Lightbulb, MessageCircleMore, MessagesSquare, Package, Repeat, Settings2, Smartphone, Users } from "lucide-react";
import { ConnectionCard } from "@/components/connection-card";
import { HistoriPercakapan } from "@/components/conversation-history";
import { KnowledgePanel } from "@/components/knowledge-panel";
import { IkonKoneksi, LangkahMulai } from "@/components/langkah-mulai";
import { TabNomor } from "@/components/tab-nomor";
import { PanelPelajaran } from "@/components/panel-pelajaran";
import { PanelKontak } from "@/components/panel-kontak";
import { HapusNomor, LencanaTerhubung, NumberSettings, SaklarBot, SaklarSinkron } from "@/components/number-settings";
import { KartuStat, Meter, Sparkline } from "@/components/stat";
import { TestChat } from "@/components/test-chat";
import { PanelKatalog } from "@/components/panel-katalog";
import { KartuSapaan, KartuTelegram, KatalogPintarTerkunci } from "@/components/katalog-pintar";
import { PanelFollowup } from "@/components/panel-followup";
import { PanelFunnel } from "@/components/panel-funnel";
import { PanelJalurResmi, PanelTemplatWa } from "@/components/panel-jalur";
import { nomorCsChatGercep } from "@/lib/followup";
import { daftarUsaha, statusUsaha } from "@/lib/followup-usaha";
import { daftarProduk, katalogBoleh } from "@/lib/katalog";
import { ambilSapaan, daftarMateri, jumlahSapaanTerkirim, statusPintar } from "@/lib/katalog-pintar";
import { statusTelegram } from "@/lib/telegram";
import { awalPeriode, daftarFunnel, rekapFunnel, statusFunnel } from "@/lib/funnel";
import { namaTahap } from "@/lib/funnel-def";
import { sisaKuotaAi, syaratBotTerpenuhi } from "@/lib/langganan";
import { sekarang } from "@/lib/db";
import { angka, formatNomor, tanggal } from "@/lib/format";
import { teksHalaman } from "@/lib/bahasa-halaman";
import { BATAS_UTUH, daftarDokumen } from "@/lib/knowledge";
import { type Nomor, nomorMilik, statHarian, tanggalWib } from "@/lib/numbers";
import { bolehLihatChat, nomorUntuk } from "@/lib/akses";
import { daftarPelajaran, jumlahPelajaran } from "@/lib/pelajaran";
import { daftarKontak, ringkasanKontak } from "@/lib/kontak";
import { ambilPesanPercakapan, daftarPercakapan, ringkasanPercakapan } from "@/lib/percakapan";
import { statusMl } from "@/lib/prospek";
import { requireUser } from "@/lib/session";
import { TUR_NOMOR } from "@/components/isi-tur";
import { TurOtomatis } from "@/components/tur";
import { turSelesai } from "@/lib/pengguna";
import { konfigurasi as konfigurasiSinkron, nomorSinkron, statusSinkron, type Status } from "@/lib/sinkron";
import { nomorSinkronCg, statusSinkronCg, type StatusCg } from "@/lib/sinkron-cg";
import { nomorSinkronAa, statusSinkronAa, type StatusAa } from "@/lib/sinkron-aa";
import { deretHarian, hariTerakhir, persen } from "@/lib/tren";
import { staf } from "@/lib/peran";

function teksStatusSinkron(s: Status | StatusCg | StatusAa): string {
  if (s.galat) return `Tarikan terakhir gagal: ${s.galat}`;
  if (!s.waktu) return "Belum pernah menarik data.";
  const produk = "produk" in s && s.produk ? `${s.produk} produk, ` : "";
  return `Terakhir diperbarui ${tanggal(s.waktu)} (${produk}${s.karakter.toLocaleString("id-ID")} karakter).`;
}

export default async function HalamanNomor(props: PageProps<"/[lang]/nomor/[id]">) {
  const { t } = await teksHalaman();
  return (
    <div>
      <nav aria-label={t("Jejak halaman", "Breadcrumb")} className="mb-5">
        <ol className="flex items-center gap-1.5 text-[13px]">
          <li>
            <Link href="/dashboard" className="font-medium text-muted transition-colors hover:text-fg">
              {t("Ringkasan", "Overview")}
            </Link>
          </li>
          <li aria-hidden>
            <ChevronRight className="size-3.5 text-faint" />
          </li>
          <li aria-current="page" className="font-medium text-fg">
            {t("Detail nomor", "Number details")}
          </li>
        </ol>
      </nav>
      <Suspense fallback={<Kerangka />}>
        <Isi params={props.params} />
      </Suspense>
    </div>
  );
}

async function Isi({ params }: { params: Promise<{ id: string }> }) {
  const { b, t } = await teksHalaman();
  const user = await requireUser();
  const nomor = await nomorUntuk(user, (await params).id);
  if (!nomor) notFound(); // nomor milik orang lain = tidak ditemukan
  const id = nomor.id;
  const admin = staf(user.peran);
  // Histori chat hanya untuk pemilik nomor & developer: admin yang membuka nomor pengguna lain tidak memuat isi percakapan sama sekali.
  const lihatChat = bolehLihatChat(user, nomor);

  const hari = hariTerakhir(tanggalWib(), 7);
  const [dokumen, sinkronIds, statusSs, sinkronCgIds, statusCg, sinkronAaIds, statusAa, ringkasanChat, daftarChat, stat, totalPelajaran, pelajaran, tur, produkDasar, katalogAktif, ml, sisaAi, pintar, funnel] = await Promise.all([
    daftarDokumen(id, admin),
    admin ? nomorSinkron() : Promise.resolve([] as number[]),
    admin ? statusSinkron() : Promise.resolve(null),
    admin ? nomorSinkronCg() : Promise.resolve([] as number[]),
    admin ? statusSinkronCg() : Promise.resolve(null),
    admin ? nomorSinkronAa() : Promise.resolve([] as number[]),
    admin ? statusSinkronAa() : Promise.resolve(null),
    ringkasanPercakapan(id),
    lihatChat ? daftarPercakapan(id) : Promise.resolve({ daftar: [], adaLagi: false }),
    statHarian(hari[0], id),
    jumlahPelajaran(id),
    daftarPelajaran(id),
    turSelesai(user.id),
    daftarProduk(id),
    admin ? Promise.resolve(true) : katalogBoleh(nomor.user_id),
    statusMl(id),
    nomor.user_id === null ? Promise.resolve(null) : sisaKuotaAi(nomor.user_id),
    nomor.user_id === null ? Promise.resolve({ diizinkan: false, aktif: false }) : statusPintar(nomor.id),
    statusFunnel(nomor),
  ]);
  // Katalog Pintar (izin per akun dari staf): materi per produk, sapaan pertama lead, dan Telegram pemilik akun.
  const milikSendiri = nomor.user_id === user.id;
  const [materi, sapaan, sapaanTerkirim, telegram] = pintar.aktif
    ? await Promise.all([daftarMateri(id), ambilSapaan(id), jumlahSapaanTerkirim(id), milikSendiri ? statusTelegram(user.id) : null])
    : [null, null, 0, null];
  // Nomor lain di akun yang sama (dari cache nomor, tanpa query): tujuan "Salin ke nomor lain" di tab Katalog.
  const nomorLain = nomor.user_id === null ? 0 : (await nomorMilik(nomor.user_id)).length - 1;
  const produk = materi ? produkDasar.map((p) => ({ ...p, materi: materi.get(p.id) ?? [] })) : produkDasar;
  const chatPertama = daftarChat.daftar[0] ? await ambilPesanPercakapan(id, daftarChat.daftar[0].id) : null;
  const total = dokumen.reduce((n, d) => n + d.jumlah_karakter, 0);
  const adaKnowledge = total > 0;
  const adaKuota = syaratBotTerpenuhi(true, sisaAi);
  const siap = syaratBotTerpenuhi(adaKnowledge, sisaAi);
  const tren = deretHarian(hari, stat);
  const kini = tren[tren.length - 1];
  const rasio = persen(kini.dibalas, kini.masuk);

  const kartuSinkron = admin && (
    <aside className="min-w-0 space-y-4">
      <p className="text-[11.5px] font-semibold tracking-[0.08em] text-muted uppercase">{t("Data otomatis · khusus admin", "Automatic data · admin only")}</p>
      <SaklarSinkron jenis="cg" id={nomor.id} aktif={sinkronCgIds.includes(nomor.id)} siap keterangan={statusCg ? teksStatusSinkron(statusCg) : ""} />
      <SaklarSinkron jenis="ss" id={nomor.id} aktif={sinkronIds.includes(nomor.id)} siap={!!konfigurasiSinkron()} keterangan={statusSs ? teksStatusSinkron(statusSs) : ""} />
      <SaklarSinkron jenis="aa" id={nomor.id} aktif={sinkronAaIds.includes(nomor.id)} siap keterangan={statusAa ? teksStatusSinkron(statusAa) : ""} />
    </aside>
  );
  // Mesin self-host: fitur yang dimatikan dari pusat tampil terkunci (pusat: selalu terbuka).
  const kunci = (kode: FiturApi, isi: ReactNode): ReactNode =>
    fiturBoleh(kode) ? (
      isi
    ) : (
      <div className="card flex items-center gap-3 p-6 text-[13.5px] text-muted">
        <Lock className="size-5 shrink-0 text-faint" aria-hidden />
        {t("Fitur ini dinonaktifkan oleh ChatGerCep.", "This feature has been disabled by ChatGerCep.")}
      </div>
    );
  const knowledge = (
    <KnowledgePanel
      numberId={nomor.id}
      total={total}
      batasUtuh={BATAS_UTUH}
      dokumen={dokumen.map((d) => ({
        id: d.id,
        judul: d.judul,
        sumber: d.sumber,
        ukuran_byte: d.ukuran_byte,
        jumlah_karakter: d.jumlah_karakter,
        tanggal: tanggal(d.created_at, b),
      }))}
    />
  );

  return (
    <div className="space-y-6">
      {/* Identitas nomor + saklar utama dalam satu kartu. */}
      <header className="card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-4">
          <span className="relative grid size-14 shrink-0 place-items-center overflow-hidden rounded-2xl bg-ink text-xl font-bold text-ink-signal uppercase">
            <span aria-hidden className="kisi-tinta absolute inset-0" />
            <span className="relative">{nomor.label.trim().charAt(0) || "#"}</span>
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
              <h1 className="truncate text-xl font-bold tracking-tight sm:text-2xl">{nomor.label}</h1>
              <LencanaTerhubung id={nomor.id} />
            </div>
            <p className="mt-0.5 text-[13.5px] text-muted tabular-nums">{nomor.wa_id ? formatNomor(nomor.wa_id) : t("Belum ada nomor tertaut", "No number linked yet")}</p>
          </div>
        </div>
        <div className="rounded-xl border border-line bg-subtle/50 px-4 py-3 sm:min-w-64" data-tur="saklar-bot">
          <SaklarBot id={nomor.id} aktif={!!nomor.bot_aktif} label={nomor.label} adaKnowledge={adaKnowledge} adaKuota={adaKuota} />
        </div>
      </header>

      <section aria-label={t("Statistik nomor ini", "Stats for this number")} className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        <KartuStat
          label={t("Pesan masuk hari ini", "Messages in today")}
          nilai={angka(kini.masuk, b)}
          ikon={<MessageCircleMore className="size-4" aria-hidden />}
          keterangan={t("7 hari: ", "7 days: ") + angka(tren.reduce((a, x) => a + x.masuk, 0), b)}
        >
          <Sparkline nilai={tren.map((x) => x.masuk)} warna="var(--c-seri-masuk)" className="h-7 w-[calc(100%-6px)]" />
        </KartuStat>
        <KartuStat
          label={t("Dibalas AI hari ini", "AI replies today")}
          nilai={angka(kini.dibalas, b)}
          ikon={<Bot className="size-4" aria-hidden />}
          keterangan={rasio === null ? t("Belum ada pesan masuk", "No incoming messages yet") : t(`${rasio}% dari pesan masuk`, `${rasio}% of incoming messages`)}
        >
          {rasio !== null && <Meter persen={rasio} label={t("Persentase pesan yang dibalas AI hari ini", "Share of messages AI replied to today")} />}
        </KartuStat>
        <KartuStat
          label={t("Pelanggan", "Customers")}
          nilai={angka(ringkasanChat.total_percakapan, b)}
          ikon={<Users className="size-4" aria-hidden />}
          keterangan={t(
            `${angka(ringkasanChat.total_masuk)} pesan masuk sepanjang waktu`,
            `${angka(ringkasanChat.total_masuk, b)} incoming ${ringkasanChat.total_masuk === 1 ? "message" : "messages"} all time`,
          )}
        />
        <KartuStat
          label={t("Dokumen Informasi Usaha", "Business Info documents")}
          nilai={angka(dokumen.length, b)}
          ikon={<FileText className="size-4" aria-hidden />}
          keterangan={total === 0 ? t("Belum ada isi", "Empty so far") : t(`${angka(total)} karakter`, `${angka(total, b)} characters`)}
        />
      </section>

      <TurOtomatis nama="nomor" langkah={TUR_NOMOR} sudah={tur.includes("nomor")} />

      {/* Satu bagian per tab, berurutan sesuai alur: sambungkan -> isi pengetahuan -> uji -> pantau -> atur. */}
      <TabNomor
        tab={[
          {
            id: "koneksi",
            label: { id: "Koneksi", en: "Connection" },
            ikon: (
              <IkonKoneksi id={nomor.id}>
                <Smartphone aria-hidden />
              </IkonKoneksi>
            ),
            tur: ["koneksi"],
            isi: (
              kunci("nomor", 
              <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
                <div className="min-w-0 space-y-6" data-tur="koneksi">
                  {nomor.jalur !== "resmi" && <ConnectionCard id={nomor.id} />}
                  <Suspense fallback={nomor.jalur === "resmi" ? <div aria-hidden className="card h-[360px] animate-denyut" /> : null}>
                    <KartuJalur nomor={nomor} admin={admin} />
                  </Suspense>
                </div>
                <LangkahMulai id={nomor.id} adaKnowledge={adaKnowledge} adaKuota={adaKuota} botAktif={!!nomor.bot_aktif && siap} />
              </div>
              )
            ),
          },
          {
            id: "knowledge",
            label: { id: "Informasi Usaha", en: "Business Info" },
            ikon: <BookOpenText aria-hidden />,
            hitung: dokumen.length,
            tur: ["knowledge"],
            isi: (
              kunci("knowledge", 
              <div className="space-y-6">
                {admin ? (
                  <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
                    <div className="min-w-0" data-tur="knowledge">
                      {knowledge}
                    </div>
                    {kartuSinkron}
                  </div>
                ) : (
                  <div data-tur="knowledge">{knowledge}</div>
                )}
                {fiturBoleh("belajar") && (
                  <PanelPelajaran
                    key={`${totalPelajaran}-${pelajaran.daftar[0]?.id ?? 0}-${nomor.belajar}`}
                    numberId={nomor.id}
                    aktif={nomor.belajar}
                    total={totalPelajaran}
                    daftarAwal={pelajaran.daftar}
                    adaLagiAwal={pelajaran.adaLagi}
                    kini={sekarang()}
                  />
                )}
              </div>
              )
            ),
          },
          {
            id: "uji-bot",
            label: { id: "Uji bot", en: "Test bot" },
            ikon: <FlaskConical aria-hidden />,
            tur: ["uji"],
            isi: (
              kunci("ai", 
              <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_300px]">
                <div className="min-w-0" data-tur="uji">
                  <TestChat numberId={nomor.id} />
                </div>
                <aside className="card p-5">
                  <h2 className="flex items-center gap-2 text-[14px] font-bold">
                    <Lightbulb className="size-4 text-accent" aria-hidden /> {t("Cara menguji", "How to test")}
                  </h2>
                  <ul className="mt-3 list-disc space-y-2.5 pl-4 text-[13px] text-muted marker:text-faint">
                    <li>{t("Tanyakan seperti pelanggan sungguhan, mis. “harganya berapa?” atau “buka jam berapa?”.", "Ask like a real customer, e.g. “how much is it?” or “what time do you open?”.")}</li>
                    <li>{t("Coba juga hal yang tidak ada di Informasi Usaha: AI harus menjawab tidak tahu, bukan mengarang.", "Also ask about something that isn’t in your Business Info: the AI should say it doesn’t know, not make things up.")}</li>
                    <li>{t("Jawaban kurang pas? Perbaiki di tab Informasi Usaha, lalu tanya lagi.", "Answer not quite right? Fix it in the Business Info tab, then ask again.")}</li>
                  </ul>
                  <p className="mt-4 rounded-lg bg-subtle px-3 py-2 text-[12px] text-muted">{t("Uji bot tidak mengirim pesan ke WhatsApp mana pun.", "Test bot never sends a message to any WhatsApp.")}</p>
                </aside>
              </div>
              )
            ),
          },
          // Tab Percakapan disembunyikan dari admin yang membuka nomor milik pengguna lain (privasi chat pelanggan).
          ...(lihatChat
            ? [
              {
                id: "percakapan",
                label: { id: "Percakapan", en: "Conversations" },
                ikon: <MessagesSquare aria-hidden />,
                hitung: ringkasanChat.total_percakapan,
                tur: ["histori"],
                isi: (
                  kunci("percakapan", 
                  <div data-tur="histori">
                    <HistoriPercakapan
                      numberId={nomor.id}
                      ringkasanAwal={ringkasanChat}
                      daftarAwal={daftarChat.daftar}
                      adaLagiAwal={daftarChat.adaLagi}
                      pesanAwal={chatPertama?.pesan ?? []}
                      adaSebelumnyaAwal={chatPertama?.adaSebelumnya ?? false}
                      kiniAwal={sekarang()}
                    />
                  </div>
                  )
                ),
              },
              ]
            : []),
          // Funnel Lead (fitur custom per nomor, izin dari staf): hanya bagi yang boleh melihat chat nomor ini.
          ...(funnel.diizinkan && lihatChat
            ? [
                {
                  id: "funnel",
                  label: { id: "Funnel", en: "Funnel" },
                  ikon: <Funnel aria-hidden />,
                  isi: (
                    <Suspense fallback={<div aria-hidden className="card h-[520px] animate-denyut" />}>
                      <TabFunnel nomor={nomor} aktif={funnel.aktif} />
                    </Suspense>
                  ),
                },
              ]
            : []),
          {
            id: "katalog",
            label: { id: "Katalog", en: "Catalog" },
            ikon: <Package aria-hidden />,
            hitung: produk.length,
            isi: kunci(
              "katalog",
              <div className="space-y-4">
                <PanelKatalog numberId={nomor.id} produk={produk} boleh={katalogAktif} pintar={pintar.aktif} nomorLain={nomorLain} />
                {pintar.aktif && sapaan ? (
                  <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                    <KartuSapaan numberId={nomor.id} awal={sapaan} produk={produk} terkirim={sapaanTerkirim} />
                    {telegram && <KartuTelegram awal={telegram} />}
                  </div>
                ) : (
                  katalogAktif && !pintar.diizinkan && <KatalogPintarTerkunci />
                )}
              </div>,
            ),
          },
          {
            id: "followup",
            label: { id: "Follow-up", en: "Follow-up" },
            ikon: <Repeat aria-hidden />,
            isi: kunci(
              "followup",
              <div className="space-y-6">
                <Suspense fallback={<div aria-hidden className="card h-[520px] animate-denyut" />}>
                  <TabFollowup nomor={nomor} />
                </Suspense>
                {nomor.jalur === "resmi" && (
                  <Suspense fallback={<div aria-hidden className="card h-[420px] animate-denyut" />}>
                    <TemplatNomor nomor={nomor} />
                  </Suspense>
                )}
              </div>,
            ),
          },
          {
            id: "pengaturan",
            label: { id: "Pengaturan", en: "Settings" },
            ikon: <Settings2 aria-hidden />,
            tur: ["pengaturan"],
            isi: (
              kunci("bot", 
              <div className="space-y-5">
                <div data-tur="pengaturan">
                  <NumberSettings
                    id={nomor.id}
                    label={nomor.label}
                    instruksi={nomor.instruksi}
                    tungguDetik={nomor.tunggu_detik}
                    tungguBacaDetik={nomor.tunggu_baca_detik}
                    jedaDetik={nomor.jeda_detik}
                    saringSpam={nomor.saring_spam}
                    saringProspek={nomor.saring_prospek}
                    ml={ml}
                    spamBoleh={fiturBoleh("spam")}
                    mlBoleh={fiturBoleh("ml")}
                  />
                </div>
                <Suspense fallback={<div aria-hidden className="card h-[360px] animate-denyut" />}>
                  <KartuKontak nomor={nomor} turSudah={tur.includes("kontak")} />
                </Suspense>
                <HapusNomor id={nomor.id} />
              </div>
              )
            ),
          },
        ]}
      />
    </div>
  );
}

/**
 * Tab Follow-up: dimuat terpisah (streaming) supaya halaman nomor tidak menunggu query follow-up. Nomor CS ChatGerCep
 * diatur dari panel admin, jadi di sini hanya diberi keterangan.
 */
async function TabFollowup({ nomor }: { nomor: Nomor }) {
  const { t } = await teksHalaman();
  if ((await nomorCsChatGercep()).has(nomor.id))
    return (
      <div className="card p-6 text-[13.5px] text-muted">
        {t("Follow-up nomor CS ChatGerCep diatur dari panel admin (Follow-up WA).", "Follow-up for the ChatGerCep CS number is managed from the admin panel (WA Follow-up).")}
      </div>
    );
  const [status, daftar] = await Promise.all([statusUsaha(nomor), daftarUsaha(nomor.id)]);
  return <PanelFollowup numberId={nomor.id} status={status} daftar={daftar} kini={sekarang()} />;
}

/** Tab Funnel: rekap 30 hari + halaman pertama kontak, dimuat terpisah (streaming) supaya halaman nomor tidak menunggu. */
async function TabFunnel({ nomor, aktif }: { nomor: Nomor; aktif: boolean }) {
  const sejak = awalPeriode(30);
  const [rekap, { daftar, adaLagi }] = await Promise.all([rekapFunnel(nomor.id, sejak), daftarFunnel(nomor.id, { sejak })]);
  return <PanelFunnel numberId={nomor.id} nama={namaTahap(nomor.funnel_nama)} aktif={aktif} awal={{ rekap, daftar, adaLagi }} />;
}

/**
 * Kartu jalur WhatsApp resmi (Cloud API Meta) di tab Koneksi. Nomor Baileys milik pengguna biasa dengan kebijakan admin
 * "Baileys saja" tidak memicu query apa pun selain membaca setelan (dari memo).
 */
async function KartuJalur({ nomor, admin }: { nomor: Nomor; admin: boolean }) {
  if (!fiturBoleh("wa.resmi") && !admin) return null;
  const { kebijakanJalur, statusResmi } = await import("@/lib/wa-resmi");
  let boleh = admin;
  if (!boleh && nomor.jalur !== "resmi" && (await kebijakanJalur()) !== "baileys") {
    const { followupBoleh } = await import("@/lib/followup-usaha");
    boleh = await followupBoleh(nomor.user_id);
  }
  if (!boleh && nomor.jalur !== "resmi") return null;
  return <PanelJalurResmi numberId={nomor.id} awal={await statusResmi(nomor.id)} boleh={boleh} />;
}

/**
 * "Jangan balas kontak yang tersimpan di HP": dimuat terpisah (streaming). Nomor yang fiturnya belum pernah dinyalakan
 * tidak punya baris kontak, jadi tiga query-nya hanya menyentuh indeks kosong.
 */
async function KartuKontak({ nomor, turSudah }: { nomor: Nomor; turSudah: boolean }) {
  const resmi = nomor.jalur === "resmi";
  const [ringkasan, tetap, semua] = await Promise.all([ringkasanKontak(nomor.id), daftarKontak(nomor.id, { tetap: true }), daftarKontak(nomor.id)]);
  return (
    <PanelKontak
      key={`${nomor.abaikan_kontak}`}
      numberId={nomor.id}
      aktif={nomor.abaikan_kontak}
      resmi={resmi}
      ringkasan={ringkasan}
      tetapAwal={tetap.daftar}
      daftarAwal={semua.daftar}
      adaLagiAwal={semua.adaLagi}
      turSudah={turSudah}
    />
  );
}

/** Template Meta untuk follow-up di luar jendela 24 jam (hanya nomor resmi). */
async function TemplatNomor({ nomor }: { nomor: Nomor }) {
  const { daftarTemplat } = await import("@/lib/wa-resmi");
  return <PanelTemplatWa numberId={nomor.id} awal={await daftarTemplat(nomor.id)} contohUsaha={nomor.nama_wa || nomor.label} />;
}

function Kerangka() {
  return (
    <div className="space-y-6" aria-hidden>
      <div className="card flex items-center gap-4 p-5">
        <div className="size-14 animate-denyut rounded-2xl bg-ink/90" />
        <div className="space-y-2">
          <div className="h-7 w-56 animate-denyut rounded-lg bg-subtle" />
          <div className="h-4 w-36 animate-denyut rounded bg-subtle" />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="card h-32 animate-denyut" />
        ))}
      </div>
      <div className="h-12 animate-denyut rounded-xl bg-subtle" />
      <div className="card h-[420px] animate-denyut" />
    </div>
  );
}

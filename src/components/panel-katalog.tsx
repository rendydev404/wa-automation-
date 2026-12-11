"use client";

import { useRef, useState, useTransition } from "react";
import Link from "@/components/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Film, ImagePlus, Loader2, Lock, Package, Pencil, Plus, Search, Trash2, X } from "lucide-react";
import { geserProdukAction, hapusProdukAction, tersediaProdukAction } from "@/app/actions";
import { BATAS_KATALOG, type Produk } from "@/lib/katalog-def";
import { useBahasa } from "./bahasa";
import { Pesan, Saklar } from "./ui";
import { MateriProduk, perkecil } from "./katalog-pintar";
import { SalinKatalog } from "./salin-katalog";

const rp = (n: number) => `Rp${n.toLocaleString("id-ID")}`;
const urlFoto = (p: Produk) => `/api/katalog/foto?id=${p.id}&v=${p.diubah}`;

/**
 * Katalog produk satu nomor (fitur paket berbayar). Produk berisi foto, nama, harga, dan keterangan; AI memakainya
 * sebagai sumber harga dan bisa mengirim daftar katalog atau foto produk ke pelanggan di WhatsApp.
 */
/**
 * `nomorLain` = jumlah nomor lain di akun yang sama: tombol "Salin ke nomor lain" hanya tampil bila ada tujuannya.
 */
export function PanelKatalog({ numberId, produk, boleh, pintar = false, nomorLain = 0 }: { numberId: number; produk: Produk[]; boleh: boolean; pintar?: boolean; nomorLain?: number }) {
  const [edit, setEdit] = useState<Produk | "baru" | null>(null);
  /** Produk yang baru ditambahkan: form "Materi jawaban"-nya langsung dibuka supaya video/PDF bisa diunggah. */
  const [bukaMateri, setBukaMateri] = useState<number | null>(null);
  const [cari, setCari] = useState("");
  const q = cari.trim().toLowerCase();
  const tampil = q ? produk.filter((p) => `${p.nama} ${p.deskripsi}`.toLowerCase().includes(q)) : produk;
  const penuh = produk.length >= BATAS_KATALOG.produk;
  const { t } = useBahasa();

  if (!boleh)
    return (
      <section className="card p-5">
        <div className="flex items-start justify-between gap-3">
          <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight">
            <Package className="size-4 text-accent" aria-hidden /> {t("Katalog produk", "Product catalog")}
          </h2>
          <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-1 text-[11.5px] font-semibold text-muted">
            <Lock className="size-3" aria-hidden /> {t("Paket berbayar", "Paid plans")}
          </span>
        </div>
        <p className="mt-2 text-[13px] text-muted">
          {t(
            "Tambahkan produk lengkap dengan foto dan harga. Saat pelanggan minta katalog atau menanyakan produk, AI langsung mengirim daftar dan foto produknya di WhatsApp.",
            "Add products with photos and prices. When customers ask for the catalog or about a product, AI sends the list and product photos right in WhatsApp.",
          )}
        </p>
        <div aria-hidden className="mt-4 grid grid-cols-3 gap-2 opacity-60">
          {[t("Produk A", "Product A"), t("Produk B", "Product B"), t("Produk C", "Product C")].map((n) => (
            <div key={n} className="rounded-xl border border-line p-2">
              <div className="aspect-square rounded-lg bg-subtle" />
              <p className="mt-1.5 truncate text-[12px] font-semibold">{n}</p>
              <p className="text-[11px] text-faint">Rp…</p>
            </div>
          ))}
        </div>
        {produk.length > 0 && (
          <p className="mt-3 text-[12.5px] text-warning">
            {t(
              `${produk.length} produk tersimpan. AI tidak memakai katalog sampai paket aktif lagi.`,
              `${produk.length} ${produk.length === 1 ? "product" : "products"} saved. AI won't use the catalog until a plan is active again.`,
            )}
          </p>
        )}
        <Link href="/langganan" className="btn btn-primary mt-4">
          {t("Lihat paket", "See plans")}
        </Link>
      </section>
    );

  return (
    <section className="card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-[15px] font-bold tracking-tight">
            <Package className="size-4 text-accent" aria-hidden /> {t("Katalog produk", "Product catalog")}
            <span className="text-[12px] font-semibold text-faint tabular-nums">
              {produk.length}/{BATAS_KATALOG.produk}
            </span>
          </h2>
          <p className="hint mt-0.5">
            {pintar
              ? t(
                  "AI mengirim daftar, foto, dan materi jawaban (brosur, video, PDF) sesuai pertanyaan pelanggan. Produk yang habis tidak ditawarkan.",
                  "AI sends the list, photos, and answer materials (brochures, videos, PDFs) based on the customer's question. Sold-out products aren't offered.",
                )
              : t(
                  "AI mengirim daftar & foto produk saat pelanggan minta katalog atau menanyakan produk. Produk yang habis tidak ditawarkan.",
                  "AI sends the product list & photos when customers ask for the catalog or about a product. Sold-out products aren't offered.",
                )}
          </p>
        </div>
        {!edit && (
          <div className="flex flex-wrap items-center gap-2">
            {nomorLain > 0 && produk.length > 0 && <SalinKatalog numberId={numberId} produk={produk} pintar={pintar} />}
            <button
              type="button"
              onClick={() => {
                setBukaMateri(null);
                setEdit("baru");
              }}
              disabled={penuh}
              className="btn btn-primary"
            >
              <Plus className="size-4" aria-hidden /> {t("Tambah produk", "Add product")}
            </button>
          </div>
        )}
      </div>

      {edit && (
        <div className="mt-4">
          <FormProduk
            key={edit === "baru" ? "baru" : edit.id}
            numberId={numberId}
            produk={edit === "baru" ? null : edit}
            pintar={pintar}
            selesai={(idBaru) => {
              if (idBaru && pintar) setBukaMateri(idBaru);
              setEdit(null);
            }}
          />
        </div>
      )}

      {produk.length > 6 && (
        <div className="relative mt-4">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" aria-hidden />
          <input value={cari} onChange={(e) => setCari(e.target.value)} placeholder={t("Cari produk…", "Search products…")} aria-label={t("Cari produk", "Search products")} className="field pl-9" />
        </div>
      )}

      {produk.length === 0 ? (
        !edit && (
          <div className="mt-4 rounded-xl border border-dashed border-line-strong px-4 py-8 text-center">
            <ImagePlus className="mx-auto size-6 text-faint" aria-hidden />
            <p className="mt-2 text-[13px] font-semibold">{t("Belum ada produk", "No products yet")}</p>
            <p className="mt-0.5 text-[12.5px] text-muted">
              {t(
                "Tambahkan foto, nama, dan harga. Coba lagi di Uji bot: “kirim katalognya dong”.",
                "Add a photo, name, and price. Then try it in Test the bot: “can you send me the catalog?”",
              )}
            </p>
          </div>
        )
      ) : (
        <ul data-analitik-privat className="mt-4 divide-y divide-line rounded-xl border border-line">
          {tampil.map((p) => (
            <BarisProduk key={p.id} numberId={numberId} p={p} semua={produk} salin={nomorLain > 0} pertama={p.id === produk[0]?.id} terakhir={p.id === produk[produk.length - 1]?.id} bisaGeser={!q} ubah={() => setEdit(p)} pintar={pintar} bukaMateri={bukaMateri === p.id} />
          ))}
          {!tampil.length && <li className="px-4 py-6 text-center text-[13px] text-muted">{t("Tidak ada produk yang cocok.", "No matching products.")}</li>}
        </ul>
      )}
    </section>
  );
}

function BarisProduk({ numberId, p, semua, salin, pertama, terakhir, bisaGeser, ubah, pintar, bukaMateri }: { numberId: number; p: Produk; semua: Produk[]; salin: boolean; pertama: boolean; terakhir: boolean; bisaGeser: boolean; ubah: () => void; pintar: boolean; bukaMateri: boolean }) {
  const router = useRouter();
  const [sedang, mulai] = useTransition();
  const [tanyaHapus, setTanyaHapus] = useState(false);
  const { t } = useBahasa();
  const jalankan = (fn: () => Promise<unknown>) =>
    mulai(async () => {
      await fn();
      router.refresh();
    });
  return (
    <li className="px-3 py-2.5">
      <div className={`flex flex-wrap items-center gap-x-3 gap-y-1.5 ${sedang ? "opacity-60" : ""}`}>
      <span className="grid size-14 shrink-0 place-items-center overflow-hidden rounded-lg bg-subtle">
        {p.adaFoto ? (
          // eslint-disable-next-line @next/next/no-img-element -- foto privat dari API sendiri (perlu sesi), bukan aset publik
          <img src={urlFoto(p)} alt={p.nama} className="size-full object-cover" loading="lazy" />
        ) : (
          <ImagePlus className="size-5 text-faint" aria-hidden />
        )}
      </span>
      <span className="min-w-[9rem] flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[13.5px] font-semibold">{p.nama}</span>
          {!p.tersedia && <span className="shrink-0 rounded-md bg-warning-soft px-1.5 py-0.5 text-[10.5px] font-bold text-warning uppercase">{t("Habis", "Sold out")}</span>}
        </span>
        <span className="block truncate text-[12.5px] font-semibold text-accent tabular-nums">{p.harga === null ? t("Harga tanya admin", "Price on request") : rp(p.harga)}</span>
        {p.deskripsi && <span className="block truncate text-[12px] text-muted">{p.deskripsi}</span>}
      </span>
      {tanyaHapus ? (
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <button type="button" data-analitik="Katalog: hapus produk (ya)" disabled={sedang} onClick={() => jalankan(() => hapusProdukAction(numberId, p.id))} className="btn bg-danger px-2.5 text-white hover:opacity-90">
            {t("Hapus", "Delete")}
          </button>
          <button type="button" data-analitik="Katalog: hapus produk (batal)" onClick={() => setTanyaHapus(false)} className="btn btn-ghost px-2.5">
            {t("Batal", "Cancel")}
          </button>
        </span>
      ) : (
        <span className="ml-auto flex shrink-0 items-center gap-1">
          <Saklar aktif={p.tersedia} onUbah={(v) => jalankan(() => tersediaProdukAction(numberId, p.id, v))} label={t(`${p.nama} tersedia`, `${p.nama} available`)} analitik="Katalog: saklar tersedia" disabled={sedang} />
          {bisaGeser && (
            <span className="ml-1 flex flex-col">
              <button type="button" data-analitik="Katalog: naikkan produk" aria-label={t(`Naikkan ${p.nama}`, `Move ${p.nama} up`)} disabled={pertama || sedang} onClick={() => jalankan(() => geserProdukAction(numberId, p.id, -1))} className="grid size-7 place-items-center rounded text-faint hover:bg-subtle hover:text-fg disabled:opacity-30 sm:size-5">
                <ArrowUp className="size-3.5" aria-hidden />
              </button>
              <button type="button" data-analitik="Katalog: turunkan produk" aria-label={t(`Turunkan ${p.nama}`, `Move ${p.nama} down`)} disabled={terakhir || sedang} onClick={() => jalankan(() => geserProdukAction(numberId, p.id, 1))} className="grid size-7 place-items-center rounded text-faint hover:bg-subtle hover:text-fg disabled:opacity-30 sm:size-5">
                <ArrowDown className="size-3.5" aria-hidden />
              </button>
            </span>
          )}
          {salin && <SalinKatalog numberId={numberId} produk={semua} pintar={pintar} satu={p} ikon />}
          <button type="button" data-analitik="Katalog: ubah produk" aria-label={t(`Ubah ${p.nama}`, `Edit ${p.nama}`)} onClick={ubah} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-subtle hover:text-fg sm:size-8">
            <Pencil className="size-4" aria-hidden />
          </button>
          <button type="button" data-analitik="Katalog: hapus produk" aria-label={t(`Hapus ${p.nama}`, `Delete ${p.nama}`)} onClick={() => setTanyaHapus(true)} className="grid size-9 place-items-center rounded-lg text-muted hover:bg-danger-soft hover:text-danger sm:size-8">
            <Trash2 className="size-4" aria-hidden />
          </button>
        </span>
      )}
      </div>
      {pintar && <MateriProduk numberId={numberId} produk={p} bukaAwal={bukaMateri} />}
    </li>
  );
}

function FormProduk({ numberId, produk, pintar, selesai }: { numberId: number; produk: Produk | null; pintar: boolean; selesai: (idBaru?: number) => void }) {
  const router = useRouter();
  const [nama, setNama] = useState(produk?.nama ?? "");
  const [harga, setHarga] = useState(produk?.harga === null || produk === null ? "" : String(produk.harga));
  const [deskripsi, setDeskripsi] = useState(produk?.deskripsi ?? "");
  const [tersedia, setTersedia] = useState(produk?.tersedia ?? true);
  const [foto, setFoto] = useState<Blob | null>(null);
  const [pratinjau, setPratinjau] = useState<string | null>(produk?.adaFoto ? urlFoto(produk) : null);
  const [hapusFoto, setHapusFoto] = useState(false);
  const [galat, setGalat] = useState("");
  const [sedang, mulai] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  const { t } = useBahasa();

  const simpan = (e: React.FormEvent) => {
    e.preventDefault();
    setGalat("");
    mulai(async () => {
      const fd = new FormData();
      fd.set("number_id", String(numberId));
      if (produk) fd.set("id", String(produk.id));
      fd.set("nama", nama);
      fd.set("harga", harga);
      fd.set("deskripsi", deskripsi);
      fd.set("tersedia", tersedia ? "1" : "0");
      if (foto) fd.set("foto", foto, "foto.jpg");
      else if (hapusFoto) fd.set("hapus_foto", "1");
      try {
        const res = await fetch("/api/katalog", { method: "POST", body: fd });
        const d = (await res.json().catch(() => ({}))) as { error?: string; id?: number };
        if (!res.ok) return setGalat(d.error ?? t(`Gagal menyimpan (HTTP ${res.status}).`, `Couldn't save (HTTP ${res.status}).`));
        router.refresh();
        selesai(produk ? undefined : d.id);
      } catch {
        setGalat(t("Koneksi terputus. Coba lagi.", "Connection lost. Please try again."));
      }
    });
  };

  return (
    <form onSubmit={simpan} className="animate-masuk rounded-xl border border-accent/40 bg-accent-soft/20 p-4">
      <div className="flex items-center justify-between gap-2">
        <p className="text-[13.5px] font-bold">{produk ? t("Ubah produk", "Edit product") : t("Produk baru", "New product")}</p>
        <button type="button" onClick={() => selesai()} aria-label={t("Tutup", "Close")} className="grid size-8 place-items-center rounded-lg text-muted hover:bg-subtle">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="mt-3 grid gap-4 sm:grid-cols-[132px_minmax(0,1fr)]">
        <div>
          <button
            type="button"
            onClick={() => input.current?.click()}
            className="group relative grid aspect-square w-full max-w-[132px] place-items-center overflow-hidden rounded-xl border border-dashed border-line-strong bg-surface text-muted hover:border-accent"
          >
            {pratinjau ? (
              // eslint-disable-next-line @next/next/no-img-element -- pratinjau lokal / foto privat
              <img src={pratinjau} alt={t("Foto produk", "Product photo")} className="size-full object-cover" />
            ) : (
              <span className="flex flex-col items-center gap-1 text-[12px]">
                <ImagePlus className="size-5" aria-hidden /> {t("Pilih foto", "Choose photo")}
              </span>
            )}
          </button>
          <p className="mt-1 max-w-[132px] text-[11.5px] text-faint">{t("Foto utama · JPG, PNG, WebP", "Main photo · JPG, PNG, WebP")}</p>
          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-label={t("Foto produk", "Product photo")}
            tabIndex={-1}
            className="sr-only"
            onChange={async (e) => {
              const berkas = e.target.files?.[0];
              e.target.value = "";
              if (!berkas) return;
              try {
                const b = await perkecil(berkas);
                setFoto(b);
                setHapusFoto(false);
                setPratinjau(URL.createObjectURL(b));
              } catch {
                setGalat(t("Foto tidak bisa dibaca. Pakai JPG, PNG, atau WebP.", "Couldn't read the photo. Use JPG, PNG, or WebP."));
              }
            }}
          />
          {pratinjau && (
            <button
              type="button"
              onClick={() => {
                setFoto(null);
                setPratinjau(null);
                setHapusFoto(true);
              }}
              className="mt-1.5 text-[12px] font-semibold text-danger hover:underline"
            >
              {t("Hapus foto", "Remove photo")}
            </button>
          )}
        </div>
        <div className="space-y-3">
          <label className="block">
            <span className="label">{t("Nama produk", "Product name")}</span>
            <input
              value={nama}
              onChange={(e) => setNama(e.target.value)}
              required
              minLength={2}
              maxLength={BATAS_KATALOG.nama}
              placeholder={t("Nama produk, mis. dengan ukuran atau varian", "Product name, e.g. with size or variant")}
              className="field"
            />
          </label>
          <label className="block">
            <span className="label">{t("Harga", "Price")}</span>
            <span className="relative block">
              <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-[13px] font-semibold text-muted">Rp</span>
              <input
                value={harga ? Number(harga).toLocaleString("id-ID") : ""}
                onChange={(e) => setHarga(e.target.value.replace(/\D/g, "").replace(/^0+(?=\d)/, "").slice(0, 10))}
                inputMode="numeric"
                placeholder={t("Kosongkan bila harga ditanyakan ke admin", "Leave empty if the price is on request")}
                className="field pl-10 tabular-nums"
              />
            </span>
          </label>
          <label className="block">
            <span className="label">{t("Keterangan (opsional)", "Description (optional)")}</span>
            <textarea
              value={deskripsi}
              onChange={(e) => setDeskripsi(e.target.value)}
              rows={2}
              maxLength={BATAS_KATALOG.deskripsi}
              placeholder={t("Ukuran, varian, bahan, isi paket…", "Size, variant, material, what's included…")}
              className="field"
            />
          </label>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-surface px-3 py-2">
            <span className="text-[13px] font-semibold">{tersedia ? t("Tersedia", "Available") : t("Habis (tidak ditawarkan AI)", "Sold out (AI won't offer it)")}</span>
            <Saklar aktif={tersedia} onUbah={setTersedia} label={t("Produk tersedia", "Product available")} />
          </div>
          {pintar && (
            <p className="flex items-start gap-2 rounded-lg border border-violet-500/25 bg-violet-500/5 px-3 py-2 text-[12.5px] text-muted">
              <Film className="mt-0.5 size-4 shrink-0 text-violet-500" aria-hidden />
              <span>
                {produk
                  ? t(
                      "Video, brosur PDF, dan gambar lain diatur di “Materi jawaban” di bawah produk ini.",
                      "Videos, PDF brochures, and other images are managed under “Answer materials” below this product.",
                    )
                  : t(
                      "Mau tambah video, brosur PDF, atau gambar lain? Simpan produk dulu, lalu form “Materi jawaban” langsung terbuka untuk mengunggahnya.",
                      "Want to add a video, PDF brochure, or other images? Save the product first, then the “Answer materials” form opens right away to upload them.",
                    )}
              </span>
            </p>
          )}
        </div>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <button type="submit" disabled={sedang} className="btn btn-primary">
          {sedang && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {produk ? t("Simpan perubahan", "Save changes") : t("Tambah ke katalog", "Add to catalog")}
        </button>
        <button type="button" onClick={() => selesai()} className="btn btn-ghost">
          {t("Batal", "Cancel")}
        </button>
        {harga && (
          <span className="text-[12px] text-muted tabular-nums">
            {t("Tampil ke pelanggan:", "Shown to customers:")} {rp(Number(harga))}
          </span>
        )}
        {galat && <Pesan ok={false}>{galat}</Pesan>}
      </div>
    </form>
  );
}

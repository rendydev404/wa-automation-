"use client";

import { useActionState, useState, useTransition } from "react";
import { Loader2, RefreshCw, Send, Unplug } from "lucide-react";
import { type HasilCrmWa, crmWaPutusAction, crmWaSambungAction, crmWaTemplatAction } from "@/app/actions-crm-wa";
import { formatNomor } from "@/lib/format";

const Pesan = ({ h }: { h: HasilCrmWa | null }) =>
  h?.pesan ? (
    <div role="status" className={`text-[12.5px] ${h.pilihan ? "text-warning" : h.ok ? "text-success" : "text-danger"}`}>
      <p>{h.pesan}</p>
      {h.gagal && (
        <ul className="mt-1 space-y-1">
          {h.gagal.map((g) => (
            <li key={g} className="break-words">
              {g}
            </li>
          ))}
        </ul>
      )}
    </div>
  ) : null;

export function FormSambung() {
  const [hasil, aksi, tunggu] = useActionState(crmWaSambungAction, null);
  // Dikendalikan supaya key tidak perlu ditempel ulang saat memilih nomor / setelah galat.
  const [key, setKey] = useState("");
  return (
    <form action={aksi} className="mt-5 space-y-4">
      <div>
        <label htmlFor="api-key-sendwia" className="label">
          API key SendWia
        </label>
        <input
          id="api-key-sendwia"
          name="api_key"
          type="password"
          value={key}
          onChange={(e) => setKey(e.target.value)}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="swk_live_…"
          className="field"
        />
        <p className="hint mt-1.5">Disimpan terenkripsi dan tidak pernah ditampilkan utuh lagi.</p>
      </div>
      {hasil?.pilihan && (
        <div>
          <label htmlFor="akun-sendwia" className="label">
            Nomor untuk CRM
          </label>
          <select id="akun-sendwia" name="akun" required defaultValue="" className="field">
            <option value="" disabled>
              Pilih nomor
            </option>
            {hasil.pilihan.map((p) => (
              <option key={p.id} value={p.id}>
                {p.nama} {p.nomor ? `(${formatNomor(p.nomor.replace(/\D/g, ""))})` : ""}
              </option>
            ))}
          </select>
        </div>
      )}
      <Pesan h={hasil} />
      <button type="submit" disabled={tunggu || !key} className="btn btn-primary">
        {tunggu && <Loader2 className="size-4 animate-spin" aria-hidden />} {tunggu ? "Memeriksa…" : "Sambungkan"}
      </button>
    </form>
  );
}

export function TombolPutus() {
  const [yakin, setYakin] = useState(false);
  const [hasil, setHasil] = useState<HasilCrmWa | null>(null);
  const [sedang, mulai] = useTransition();
  if (!yakin)
    return (
      <button type="button" onClick={() => setYakin(true)} className="btn btn-danger">
        <Unplug className="size-4" aria-hidden /> Putuskan
      </button>
    );
  return (
    <div className="space-y-2">
      <p className="max-w-xs text-[12.5px] text-muted">Sapaan otomatis dan jawaban AI di nomor ini akan berhenti. Riwayat chat tetap ada.</p>
      <div className="flex gap-2">
        <button type="button" disabled={sedang} onClick={() => mulai(async () => setHasil(await crmWaPutusAction()))} className="btn btn-danger border-danger/30">
          {sedang && <Loader2 className="size-4 animate-spin" aria-hidden />} Ya, putuskan
        </button>
        <button type="button" disabled={sedang} onClick={() => setYakin(false)} className="btn btn-ghost">
          Batal
        </button>
      </div>
      <Pesan h={hasil} />
    </div>
  );
}

export function TombolTemplat({ belum }: { belum: number }) {
  const [hasil, setHasil] = useState<HasilCrmWa | null>(null);
  const [aksi, setAksi] = useState<"ajukan" | "sinkron" | null>(null);
  const [sedang, mulai] = useTransition();
  const jalan = (a: "ajukan" | "sinkron") => {
    setAksi(a);
    mulai(async () => setHasil(await crmWaTemplatAction(a)));
  };
  return (
    <div className="max-w-xl space-y-2 sm:ml-auto">
      <div className="flex flex-wrap gap-2 sm:justify-end">
        <button type="button" disabled={sedang} onClick={() => jalan("sinkron")} className="btn btn-ghost">
          <RefreshCw className={`size-4 ${sedang && aksi === "sinkron" ? "animate-spin" : ""}`} aria-hidden /> Perbarui status
        </button>
        {belum > 0 && (
          <button type="button" disabled={sedang} onClick={() => jalan("ajukan")} className="btn btn-primary">
            {sedang && aksi === "ajukan" ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <Send className="size-4" aria-hidden />} Ajukan {belum} template
          </button>
        )}
      </div>
      <Pesan h={hasil} />
    </div>
  );
}

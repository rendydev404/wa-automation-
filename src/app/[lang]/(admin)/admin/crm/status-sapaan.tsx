import Link from "next/link";
import { Clock, Inbox, MessageCircleReply } from "lucide-react";
import type { SapaanAkun } from "@/lib/crm-wa-def";
import { waktuSingkatWib } from "@/lib/format";

const STATUS: Record<string, string> = { mengirim: "Mengirim", terkirim: "Terkirim", sampai: "Sampai", dibaca: "Dibaca", gagal: "Gagal" };

/** Keadaan sapaan otomatis satu akun: menunggu giliran, atau status kiriman terakhir + tautan ke chatnya di Inbox. */
export function StatusSapaan({ s, menunggu, kini }: { s: SapaanAkun | undefined; menunggu: boolean; kini: number }) {
  if (!s)
    return menunggu ? (
      <p className="flex items-center gap-1.5 text-[12px] font-medium text-muted lg:justify-center">
        <Clock className="size-3.5" aria-hidden /> Menunggu giliran
      </p>
    ) : null;
  const teks = s.janganSapa ? "Minta berhenti" : s.dibalas ? "Dibalas" : s.status ? STATUS[s.status] : "Chat masuk";
  const warna = s.janganSapa || s.status === "gagal" ? "text-danger" : s.dibalas || !s.status ? "text-success" : "text-fg";
  const Ikon = s.dibalas ? MessageCircleReply : Inbox;
  return (
    <Link
      href={`/admin/crm/inbox?chat=${s.chatId}`}
      prefetch={false}
      data-analitik="CRM: buka chat dari daftar"
      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-2 text-[12.5px] font-semibold hover:bg-subtle"
    >
      <Ikon className={`size-4 ${warna}`} aria-hidden /> <span className={warna}>{teks}</span>
      {s.pada && <span className="font-normal text-faint tabular-nums">{waktuSingkatWib(s.pada, kini).replace(/ \d{4}$/, "")}</span>}
    </Link>
  );
}

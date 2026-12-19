import { type ReactNode, Suspense } from "react";
import Link from "next/link";
import { jumlahBelumInbox } from "@/lib/crm-wa";
import { requireStaf } from "@/lib/session";

async function Belum() {
  await requireStaf();
  const n = await jumlahBelumInbox();
  return n > 0 ? (
    <span className="ml-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-accent px-1.5 text-[11px] font-bold text-[var(--c-on-accent)] tabular-nums" aria-label={`${n} chat belum dibaca`}>
      {n > 99 ? "99+" : n}
    </span>
  ) : null;
}

/** Judul + tab halaman CRM: daftar akun | inbox WhatsApp resmi | sambungan WhatsApp resmi. */
export function KepalaCrm({ aktif, children }: { aktif: "akun" | "inbox" | "resmi"; children: ReactNode }) {
  const tab = [
    { id: "akun", href: "/admin/crm", label: "Daftar akun" },
    { id: "inbox", href: "/admin/crm/inbox", label: "Inbox" },
    { id: "resmi", href: "/admin/crm/resmi", label: "WhatsApp resmi" },
  ] as const;
  return (
    <div>
      <p className="text-[11.5px] font-semibold tracking-[0.08em] text-accent uppercase">Panel admin</p>
      <h1 className="mt-1.5 text-2xl font-bold tracking-tight sm:text-[28px]">CRM</h1>
      <p className="mt-1 max-w-2xl text-muted">{children}</p>
      <nav aria-label="Bagian CRM" className="mt-4 flex gap-1 border-b border-line">
        {tab.map((t) => (
          <Link
            key={t.id}
            prefetch={false}
            href={t.href}
            aria-current={aktif === t.id ? "page" : undefined}
            data-analitik={`CRM: tab ${t.label}`}
            className={`-mb-px inline-flex min-h-10 items-center border-b-2 px-3 text-[13.5px] font-semibold whitespace-nowrap transition-colors sm:px-3.5 ${aktif === t.id ? "border-accent text-accent" : "border-transparent text-muted hover:text-fg"}`}
          >
            {t.label}
            {t.id === "inbox" && (
              <Suspense fallback={null}>
                <Belum />
              </Suspense>
            )}
          </Link>
        ))}
      </nav>
    </div>
  );
}

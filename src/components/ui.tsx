import Link from "next/link";
import type { DoseState, MedicineStatus } from "../lib/schedule";

export const btnPrimary =
  "inline-flex items-center justify-center gap-2 rounded-md bg-brand px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-brand-strong disabled:cursor-not-allowed disabled:opacity-60";
export const btnSecondary =
  "inline-flex items-center justify-center gap-2 rounded-md border border-line bg-surface px-4 py-2.5 text-sm font-medium text-ink transition-colors hover:bg-canvas disabled:cursor-not-allowed disabled:opacity-60";
export const btnDanger =
  "inline-flex items-center justify-center gap-2 rounded-md bg-missed px-4 py-2.5 text-sm font-medium text-white transition-colors hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-60";
export const btnSmall = "!px-3 !py-1.5";

const DOSE_BADGE: Record<DoseState, { label: string; cls: string }> = {
  taken: { label: "Taken", cls: "bg-taken-soft text-taken" },
  skipped: { label: "Skipped", cls: "bg-skipped-soft text-skipped" },
  missed: { label: "Missed", cls: "bg-missed-soft text-missed" },
  overdue: { label: "Overdue", cls: "bg-missed-soft text-missed" },
  due: { label: "Due now", cls: "bg-brand-soft text-brand-strong" },
  upcoming: { label: "Upcoming", cls: "bg-canvas text-muted border border-line" },
};

export function DoseBadge({ state }: { state: DoseState }) {
  const { label, cls } = DOSE_BADGE[state];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}

const MED_BADGE: Record<MedicineStatus, { label: string; cls: string }> = {
  active: { label: "Active", cls: "bg-taken-soft text-taken" },
  upcoming: { label: "Starts later", cls: "bg-brand-soft text-brand-strong" },
  ended: { label: "Ended", cls: "bg-canvas text-muted border border-line" },
};

export function MedicineBadge({ status }: { status: MedicineStatus }) {
  const { label, cls } = MED_BADGE[status];
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium ${cls}`}>{label}</span>;
}

export function EmptyState({
  title,
  children,
  action,
}: {
  title: string;
  children?: React.ReactNode;
  action?: { href: string; label: string };
}) {
  return (
    <div className="rounded-lg border border-dashed border-line bg-surface px-6 py-10 text-center">
      <h2 className="font-display text-xl text-ink">{title}</h2>
      {children ? <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">{children}</p> : null}
      {action ? (
        <Link href={action.href} className={`${btnPrimary} mt-5`}>
          {action.label}
        </Link>
      ) : null}
    </div>
  );
}

const NOTICES: Record<string, { tone: "ok" | "error"; text: string }> = {
  added: { tone: "ok", text: "Medicine added." },
  updated: { tone: "ok", text: "Medicine updated." },
  deleted: { tone: "ok", text: "Medicine and its dose history deleted." },
  missing: { tone: "error", text: "That medicine no longer exists." },
  prescription_created: { tone: "ok", text: "Medicine prescribed. The change was recorded in the patient’s activity log." },
  prescription_updated: { tone: "ok", text: "Prescription updated. The change was recorded in the patient’s activity log." },
  document_uploaded: { tone: "ok", text: "Document uploaded." },
  document_deleted: { tone: "ok", text: "Document deleted." },
  missing_document: { tone: "error", text: "That document no longer exists." },
  left_share: { tone: "ok", text: "You stopped viewing that patient. They can invite you again if they want to." },
  missing_share: { tone: "error", text: "You don’t have access to that patient any more." },
  error: { tone: "error", text: "Something went wrong. Please try again." },
};

export function Notice({ code }: { code?: string }) {
  const notice = code ? NOTICES[code] : undefined;
  if (!notice) return null;
  const cls =
    notice.tone === "ok"
      ? "border-taken/30 bg-taken-soft text-taken"
      : "border-missed/30 bg-missed-soft text-missed";
  return (
    <div role={notice.tone === "ok" ? "status" : "alert"} className={`mb-6 rounded-md border px-3.5 py-3 text-sm ${cls}`}>
      {notice.text}
    </div>
  );
}

export function PageHeading({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 className="font-display text-3xl text-ink sm:text-4xl">{title}</h1>
        {subtitle ? <p className="mt-1.5 text-sm text-muted">{subtitle}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

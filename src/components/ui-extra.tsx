import Link from "next/link";
import { btnPrimary } from "./ui";

export function AccessDenied() {
  return (
    <div role="alert" className="rounded-lg border border-line bg-surface px-6 py-10 text-center">
      <h1 className="font-display text-2xl text-ink">You don’t have access to this</h1>
      <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
        Either it doesn’t exist, or its owner hasn’t shared it with you, or the access was withdrawn.
      </p>
      <Link href="/dashboard" className={`${btnPrimary} mt-5`}>
        Back to Today
      </Link>
    </div>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-4 py-4">
      <p className="text-xs font-medium uppercase tracking-wide text-muted">{label}</p>
      <p className="mt-1.5 font-display text-3xl text-ink">{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

export function SourceNote({ source, prescribedBy }: { source?: string; prescribedBy?: { name: string; role: string } }) {
  if (source === "professional" && prescribedBy) {
    return (
      <span className="inline-flex rounded-full bg-brand-soft px-2.5 py-0.5 text-xs font-medium text-brand-strong">
        Prescribed by {prescribedBy.name} ({prescribedBy.role})
      </span>
    );
  }
  return null;
}

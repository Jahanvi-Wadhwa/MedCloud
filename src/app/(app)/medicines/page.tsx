import type { Metadata } from "next";
import Link from "next/link";
import { EmptyState, MedicineBadge, Notice, PageHeading, btnPrimary, btnSecondary } from "../../../components/ui";
import { SourceNote } from "../../../components/ui-extra";
import { requireUser } from "../../../lib/auth/current-user";
import { frequencyLabel, rangeLabel, timesLabel } from "../../../lib/medicines/format";
import { medicineStatus, type MedicineStatus } from "../../../lib/schedule";
import { getTodayData } from "../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "Medicines — MedCloud", robots: { index: false } };

const FILTERS: { value: "all" | MedicineStatus; label: string }[] = [
  { value: "all", label: "All" },
  { value: "active", label: "Active" },
  { value: "upcoming", label: "Starts later" },
  { value: "ended", label: "Ended" },
];

export default async function MedicinesPage({ searchParams }: PageProps<"/medicines">) {
  const user = await requireUser();
  const sp = await searchParams;
  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? "";
  const q = one(sp.q).trim().slice(0, 80);
  const status = FILTERS.some((f) => f.value === one(sp.status)) ? one(sp.status) : "all";
  const { medicines, today } = await getTodayData(user.id);

  const shown = medicines.filter((m) => {
    if (q && !`${m.name} ${m.dosage}`.toLowerCase().includes(q.toLowerCase())) return false;
    return status === "all" || medicineStatus(m, today) === status;
  });

  return (
    <>
      <Notice code={one(sp.notice)} />
      <PageHeading
        title="Medicines"
        subtitle={`${medicines.length} ${medicines.length === 1 ? "medicine" : "medicines"} saved`}
        actions={<Link href="/medicines/new" className={btnPrimary}>Add medicine</Link>}
      />

      {medicines.length === 0 ? (
        <EmptyState title="No medicines yet" action={{ href: "/medicines/new", label: "Add a medicine" }}>
          Add a medicine with its dose and the times you take it.
        </EmptyState>
      ) : (
        <>
          <form method="get" role="search" className="mb-5 flex flex-wrap items-end gap-3">
            <div className="min-w-[12rem] flex-1">
              <label htmlFor="q" className="mb-1.5 block text-sm font-medium text-ink">Search</label>
              <input id="q" name="q" defaultValue={q} placeholder="Name or dosage" maxLength={80}
                className="block w-full rounded-md border border-line bg-surface px-3.5 py-2.5 text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25" />
            </div>
            <div>
              <label htmlFor="status" className="mb-1.5 block text-sm font-medium text-ink">Show</label>
              <select id="status" name="status" defaultValue={status}
                className="block rounded-md border border-line bg-surface px-3.5 py-2.5 text-base focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25">
                {FILTERS.map((f) => <option key={f.value} value={f.value}>{f.label}</option>)}
              </select>
            </div>
            <button type="submit" className={btnSecondary}>Apply</button>
            {q || status !== "all" ? <Link href="/medicines" className="py-2.5 text-sm text-brand underline underline-offset-4">Clear</Link> : null}
          </form>

          {shown.length === 0 ? (
            <EmptyState title="No matches">No medicines match your search or filter.</EmptyState>
          ) : (
            <ul className="space-y-3">
              {shown.map((m) => (
                <li key={m.id} className="rounded-lg border border-line bg-surface p-4 transition-colors hover:border-brand/40">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <Link href={`/medicines/${m.id}`} className="font-medium text-ink underline-offset-4 hover:underline">
                        {m.name}
                      </Link>
                      <span className="text-muted"> · {m.dosage}</span>
                      <p className="mt-1 text-sm text-muted">{frequencyLabel(m.frequency)} at {timesLabel(m.times)}</p>
                      <p className="text-sm text-muted">{rangeLabel(m)}</p>
                      <div className="mt-1.5"><SourceNote source={m.source} prescribedBy={m.prescribedBy} /></div>
                    </div>
                    <div className="flex items-center gap-3">
                      <MedicineBadge status={medicineStatus(m, today)} />
                      <Link href={`/medicines/${m.id}/edit`} className="text-sm font-medium text-brand underline underline-offset-4">Edit</Link>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </>
  );
}

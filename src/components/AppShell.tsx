import Link from "next/link";
import { signOut } from "../lib/auth/actions";
import { requireUser } from "../lib/auth/current-user";
import { getRepository } from "../lib/repository";
import { getTodayData } from "../lib/today";
import { NavLinks } from "./NavLinks";
import { Reminders } from "./Reminders";
import { TimeZoneSync } from "./TimeZoneSync";

export async function AppShell({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  const today = await getTodayData(user.id);
  const showShared =
    Boolean(user.professional) || (await getRepository().listSharesByGrantee(user.id)).some((s) => s.status === "active");

  return (
    <div className="flex flex-1 flex-col">
      <TimeZoneSync current={today.timeZone} stored={user.timeZone} />
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-3">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
            <Link href="/dashboard" className="font-display text-xl tracking-tight text-brand-strong">
              MedCloud
            </Link>
            <NavLinks showShared={showShared} professional={Boolean(user.professional)} />
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden max-w-[14rem] truncate text-sm text-muted md:block">{user.email}</span>
            <form action={signOut}>
              <button
                type="submit"
                className="rounded-md border border-line px-3.5 py-2 text-sm font-medium text-ink transition-colors hover:bg-canvas"
              >
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-8">
        <Reminders
          timeZone={today.timeZone}
          doses={today.pending.map((d) => ({
            key: `${d.medicineId}|${d.date}|${d.time}`,
            name: d.name,
            dosage: d.dosage,
            time: d.time,
          }))}
        />
        <div className="mt-4">{children}</div>
      </main>
    </div>
  );
}

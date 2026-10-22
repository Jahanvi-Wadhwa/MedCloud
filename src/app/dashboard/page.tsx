import type { Metadata } from "next";
import Link from "next/link";
import { requireUser } from "../../lib/auth/current-user";
import { signOut } from "../../lib/auth/actions";
import { getRepository } from "../../lib/repository";

export const instant = false;

export const metadata: Metadata = {
  title: "Dashboard — MedCloud",
  robots: { index: false },
};

export default async function DashboardPage() {
  const user = await requireUser();
  const backend = getRepository().backend;
  const firstName = user.name.split(" ")[0];

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b border-line bg-surface">
        <div className="mx-auto flex w-full max-w-5xl items-center justify-between gap-4 px-5 py-3.5">
          <Link href="/" className="font-display text-xl tracking-tight text-brand-strong">
            MedCloud
          </Link>
          <div className="flex items-center gap-4">
            <span className="hidden max-w-[16rem] truncate text-sm text-muted sm:block">
              {user.email}
            </span>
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

      <main className="mx-auto w-full max-w-5xl flex-1 px-5 py-10">
        <h1 className="font-display text-3xl text-ink sm:text-4xl">Hello, {firstName}</h1>
        <p className="mt-2 text-sm text-muted sm:hidden">{user.email}</p>

        <section
          aria-labelledby="schedule-heading"
          className="mt-8 rounded-lg border border-dashed border-line bg-surface px-6 py-12 text-center"
        >
          <h2 id="schedule-heading" className="font-display text-2xl text-ink">
            No medicines yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted">
            Your daily schedule and adherence history will appear here once medicines can be
            added. That is the next step in building MedCloud.
          </p>
        </section>

        <p className="mt-6 text-xs text-muted">
          {backend === "local"
            ? "Development mode: your data is stored in a local file on this computer, not in the cloud."
            : "Your data is stored in the cloud."}
        </p>
      </main>
    </div>
  );
}

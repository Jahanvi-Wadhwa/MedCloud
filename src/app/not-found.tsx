import Link from "next/link";

export default function NotFound() {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-5 py-16 text-center">
      <h1 className="font-display text-3xl text-ink">Page not found</h1>
      <p className="mt-2 text-sm text-muted">That page or medicine doesn’t exist, or it isn’t yours.</p>
      <Link href="/dashboard" className="mt-6 rounded-md bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-strong">
        Go to Today
      </Link>
    </main>
  );
}

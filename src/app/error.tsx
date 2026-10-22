"use client";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex flex-1 flex-col items-center justify-center px-5 py-16 text-center">
      <h1 className="font-display text-3xl text-ink">Something went wrong</h1>
      <p className="mt-2 text-sm text-muted">Your data was not lost. Please try again.</p>
      <button onClick={reset} className="mt-6 rounded-md bg-brand px-4 py-2.5 text-sm font-medium text-white hover:bg-brand-strong">
        Try again
      </button>
    </main>
  );
}

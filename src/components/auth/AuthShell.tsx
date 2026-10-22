import Link from "next/link";

export function AuthShell({
  title,
  subtitle,
  footer,
  children,
}: {
  title: string;
  subtitle: string;
  footer: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <main className="flex flex-1 flex-col items-center px-5 py-10 sm:py-16">
      <Link
        href="/"
        className="font-display text-2xl tracking-tight text-brand-strong"
      >
        MedCloud
      </Link>

      <div className="mt-10 w-full max-w-md rounded-lg border border-line bg-surface p-6 sm:p-8">
        <h1 className="font-display text-3xl leading-tight text-ink">{title}</h1>
        <p className="mt-2 text-sm text-muted">{subtitle}</p>
        <div className="mt-6">{children}</div>
      </div>

      <p className="mt-6 text-sm text-muted">{footer}</p>

      <p className="mt-10 max-w-md text-center text-xs leading-relaxed text-muted">
        MedCloud records the schedules you enter and helps you keep track of them.
        It does not give medical advice. Ask your doctor or pharmacist about your
        medicines.
      </p>
    </main>
  );
}

"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/dashboard", label: "Today" },
  { href: "/medicines", label: "Medicines" },
  { href: "/history", label: "History" },
  { href: "/documents", label: "Documents" },
  { href: "/sharing", label: "Care team" },
];

export function NavLinks({ showShared, professional = false }: { showShared: boolean; professional?: boolean }) {
  const pathname = usePathname();
  const links = [
    ...LINKS,
    ...(showShared ? [{ href: "/shared", label: professional ? "Patients" : "Shared with me" }] : []),
    { href: "/settings/reminders", label: "Reminders" },
  ];
  return (
    <nav aria-label="Main" className="flex flex-wrap gap-1">
      {links.map((l) => {
        const active = pathname === l.href || pathname.startsWith(`${l.href}/`);
        return (
          <Link
            key={l.href}
            href={l.href}
            aria-current={active ? "page" : undefined}
            className={`rounded-md px-3 py-2 text-sm font-medium transition-colors ${
              active ? "bg-brand-soft text-brand-strong" : "text-muted hover:bg-canvas hover:text-ink"
            }`}
          >
            {l.label}
          </Link>
        );
      })}
    </nav>
  );
}

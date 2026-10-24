import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { RegisterForm } from "../../../components/auth/RegisterForm";
import { getCurrentUser } from "../../../lib/auth/current-user";
import { safeNext } from "../../../lib/auth/next";

export const instant = false;
export const metadata: Metadata = { title: "Create your account — MedCloud" };

export default async function GetStartedPage({ searchParams }: PageProps<"/get-started">) {
  const sp = await searchParams;
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next, "");
  if (await getCurrentUser()) redirect(next || "/dashboard");

  return (
    <AuthShell
      title="Create your account"
      subtitle="Keep your medicine schedule in one place."
      footer={
        <>
          Already have an account?{" "}
          <Link href={next ? `/sign-in?next=${encodeURIComponent(next)}` : "/sign-in"} className="font-medium text-brand underline underline-offset-4">
            Sign in
          </Link>
        </>
      }
    >
      <RegisterForm next={next || undefined} />
    </AuthShell>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { SignInForm } from "../../../components/auth/SignInForm";
import { getCurrentUser } from "../../../lib/auth/current-user";
import { safeNext } from "../../../lib/auth/next";


export const instant = false;
export const metadata: Metadata = { title: "Sign in — MedCloud" };

export default async function SignInPage({ searchParams }: PageProps<"/sign-in">) {
  const sp = await searchParams;
  const next = safeNext(Array.isArray(sp.next) ? sp.next[0] : sp.next, "");
  if (await getCurrentUser()) redirect(next || "/dashboard");

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to see today's medicine schedule."
      footer={
        <>
          New to MedCloud?{" "}
          <Link href={next ? `/get-started?next=${encodeURIComponent(next)}` : "/get-started"} className="font-medium text-brand underline underline-offset-4">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm next={next || undefined} />
    </AuthShell>
  );
}

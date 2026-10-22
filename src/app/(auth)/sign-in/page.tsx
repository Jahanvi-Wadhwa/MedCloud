import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { SignInForm } from "../../../components/auth/SignInForm";
import { getCurrentUser } from "../../../lib/auth/current-user";


export const instant = false;
export const metadata: Metadata = { title: "Sign in — MedCloud" };

export default async function SignInPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to see today's medicine schedule."
      footer={
        <>
          New to MedCloud?{" "}
          <Link href="/get-started" className="font-medium text-brand underline underline-offset-4">
            Create an account
          </Link>
        </>
      }
    >
      <SignInForm />
    </AuthShell>
  );
}

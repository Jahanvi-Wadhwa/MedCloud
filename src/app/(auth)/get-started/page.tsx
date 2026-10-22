import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { AuthShell } from "../../../components/auth/AuthShell";
import { RegisterForm } from "../../../components/auth/RegisterForm";
import { getCurrentUser } from "../../../lib/auth/current-user";

export const instant = false;
export const metadata: Metadata = { title: "Create your account — MedCloud" };

export default async function GetStartedPage() {
  if (await getCurrentUser()) redirect("/dashboard");

  return (
    <AuthShell
      title="Create your account"
      subtitle="Keep your medicine schedule in one place."
      footer={
        <>
          Already have an account?{" "}
          <Link href="/sign-in" className="font-medium text-brand underline underline-offset-4">
            Sign in
          </Link>
        </>
      }
    >
      <RegisterForm />
    </AuthShell>
  );
}

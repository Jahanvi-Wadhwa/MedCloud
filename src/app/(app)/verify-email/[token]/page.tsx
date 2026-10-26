import type { Metadata } from "next";
import Link from "next/link";
import { btnPrimary } from "../../../../components/ui";
import { requireUser } from "../../../../lib/auth/current-user";
import { readVerificationToken } from "../../../../lib/auth/email-verification";
import { confirmEmailAction } from "../../../../lib/auth/verification-actions";

export const instant = false;
export const metadata: Metadata = { title: "Confirm email — MedCloud", robots: { index: false } };

function safeDecode(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}

export default async function VerifyEmailPage({ params }: PageProps<"/verify-email/[token]">) {
  const user = await requireUser();
  const token = safeDecode((await params).token);
  const secret = process.env.SESSION_SECRET ?? "";
  const claim = token && secret.length >= 32 ? await readVerificationToken(secret, token) : null;
  const mine = claim && claim.userId === user.id && claim.email === user.email.trim().toLowerCase();

  if (user.emailVerifiedAt && mine) {
    return (
      <div className="mx-auto max-w-lg rounded-lg border border-line bg-surface px-6 py-8">
        <h1 className="font-display text-2xl text-ink">Email address confirmed</h1>
        <p className="mt-2 text-sm text-muted">Nothing more to do. <Link href="/settings/reminders" className="text-brand underline underline-offset-4">Go to Reminders</Link></p>
      </div>
    );
  }
  if (!mine) {
    return (
      <div role="alert" className="mx-auto max-w-lg rounded-lg border border-line bg-surface px-6 py-8">
        <h1 className="font-display text-2xl text-ink">This link can’t be used</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted">
          It may have expired, or it was sent to a different account. Sign in with the address it was sent to, then request a new link under Reminders.
        </p>
      </div>
    );
  }
  return (
    <div className="mx-auto max-w-lg rounded-lg border border-line bg-surface p-6">
      <h1 className="font-display text-2xl text-ink">Confirm your email address</h1>
      <p className="mt-3 text-sm leading-relaxed text-ink">Confirm that {user.email} is your address.</p>
      <form action={confirmEmailAction} className="mt-5">
        <input type="hidden" name="token" value={token} />
        <button type="submit" className={btnPrimary}>Confirm email</button>
      </form>
    </div>
  );
}

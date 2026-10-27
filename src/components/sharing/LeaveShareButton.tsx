"use client";

import { useState } from "react";
import { leaveShareAction } from "../../lib/sharing/actions";
import { btnDanger, btnSecondary } from "../ui";

/** Ends the signed-in caregiver's or professional's own access to one patient, after a confirmation. */
export function LeaveShareButton({ patientId, kind, name }: { patientId: string; kind: "caregiver" | "professional"; name: string }) {
  const [confirming, setConfirming] = useState(false);
  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={btnSecondary} aria-label={`Stop viewing ${name}`}>
        Stop viewing
      </button>
    );
  }
  return (
    <form
      action={leaveShareAction}
      role="alertdialog"
      aria-label={`Confirm you stop viewing ${name}`}
      className="flex flex-wrap items-center gap-2 rounded-md border border-missed/30 bg-missed-soft px-3 py-2"
    >
      <input type="hidden" name="patientId" value={patientId} />
      <input type="hidden" name="kind" value={kind} />
      <p className="text-sm text-missed">Stop viewing {name}? You will need a new invitation to see them again.</p>
      <button type="submit" className={btnDanger}>Yes, stop viewing</button>
      <button type="button" onClick={() => setConfirming(false)} className={btnSecondary} autoFocus>Cancel</button>
    </form>
  );
}

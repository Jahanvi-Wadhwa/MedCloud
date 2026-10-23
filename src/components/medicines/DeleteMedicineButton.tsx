"use client";

import { useState } from "react";
import { deleteMedicineAction } from "../../lib/medicines/actions";
import { btnDanger, btnSecondary } from "../ui";

export function DeleteMedicineButton({ id, name }: { id: string; name: string }) {
  const [confirming, setConfirming] = useState(false);

  if (!confirming) {
    return (
      <button type="button" onClick={() => setConfirming(true)} className={btnSecondary}>
        Delete
      </button>
    );
  }
  return (
    <form
      action={deleteMedicineAction}
      className="flex flex-wrap items-center gap-2 rounded-md border border-missed/30 bg-missed-soft px-3 py-2"
      role="alertdialog"
      aria-label={`Confirm deleting ${name}`}
    >
      <input type="hidden" name="id" value={id} />
      <p className="text-sm text-missed">Delete {name} and all its dose history? This cannot be undone.</p>
      <button type="submit" className={btnDanger}>
        Yes, delete
      </button>
      <button type="button" onClick={() => setConfirming(false)} className={btnSecondary} autoFocus>
        Cancel
      </button>
    </form>
  );
}

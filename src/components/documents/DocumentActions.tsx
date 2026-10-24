"use client";

import { useState } from "react";
import { deleteDocumentAction, setDocumentSharedAction } from "../../lib/documents/actions";
import { btnDanger, btnSecondary } from "../ui";

export function DocumentActions({ id, title, shared }: { id: string; title: string; shared: boolean }) {
  const [confirming, setConfirming] = useState(false);
  if (confirming) {
    return (
      <form action={deleteDocumentAction} role="alertdialog" aria-label={`Confirm deleting ${title}`}
        className="flex flex-wrap items-center gap-2 rounded-md border border-missed/30 bg-missed-soft px-3 py-2">
        <input type="hidden" name="id" value={id} />
        <p className="text-sm text-missed">Delete “{title}” permanently? This cannot be undone.</p>
        <button type="submit" className={btnDanger}>Yes, delete</button>
        <button type="button" onClick={() => setConfirming(false)} className={btnSecondary} autoFocus>Cancel</button>
      </form>
    );
  }
  return (
    <div className="flex flex-wrap gap-2">
      <form action={setDocumentSharedAction}>
        <input type="hidden" name="id" value={id} />
        <input type="hidden" name="shared" value={String(!shared)} />
        <button type="submit" className={btnSecondary}>{shared ? "Stop sharing" : "Share with care team"}</button>
      </form>
      <button type="button" onClick={() => setConfirming(true)}
        className="inline-flex items-center justify-center rounded-md border border-missed bg-surface px-4 py-2.5 text-sm font-medium text-missed transition-colors hover:bg-missed-soft"
        aria-label={`Delete ${title}`}>
        Delete
      </button>
    </div>
  );
}

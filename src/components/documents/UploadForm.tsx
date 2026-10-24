"use client";

import { useActionState, useState } from "react";
import { uploadDocumentAction, type UploadState } from "../../lib/documents/actions";
import { DOCUMENT_KINDS, MAX_DOCUMENT_BYTES } from "../../lib/documents/validation";
import { FormError } from "../auth/fields";
import { btnPrimary } from "../ui";

const input =
  "block w-full rounded-md border border-line bg-surface px-3.5 py-2.5 text-base text-ink focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/25 aria-[invalid=true]:border-missed";

export function UploadForm() {
  const [state, action, pending] = useActionState<UploadState, FormData>(uploadDocumentAction, {});
  const [tooBig, setTooBig] = useState(false);
  const err = (f: string) => (state.field === f ? state.error : undefined);
  return (
    <form action={action} className="space-y-4" encType="multipart/form-data">
      <FormError message={state.field ? undefined : state.error} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="doc-title" className="mb-1.5 block text-sm font-medium text-ink">Title</label>
          <input id="doc-title" name="title" required maxLength={100} defaultValue={state.values?.title} disabled={pending}
            aria-invalid={err("title") ? true : undefined} aria-describedby={err("title") ? "doc-title-error" : undefined} className={input} />
          {err("title") ? <p id="doc-title-error" className="mt-1.5 text-sm text-missed">{err("title")}</p> : null}
        </div>
        <div>
          <label htmlFor="doc-kind" className="mb-1.5 block text-sm font-medium text-ink">Kind</label>
          <select id="doc-kind" name="kind" defaultValue={state.values?.kind || "prescription"} disabled={pending} className={input}>
            {DOCUMENT_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
          </select>
        </div>
      </div>
      <div>
        <label htmlFor="doc-file" className="mb-1.5 block text-sm font-medium text-ink">File</label>
        <input id="doc-file" name="file" type="file" required accept="application/pdf,image/png,image/jpeg,.pdf,.png,.jpg,.jpeg" disabled={pending}
          onChange={(e) => setTooBig((e.target.files?.[0]?.size ?? 0) > MAX_DOCUMENT_BYTES)}
          aria-invalid={err("file") || tooBig ? true : undefined} aria-describedby="doc-file-hint" className={`${input} file:mr-3 file:rounded file:border-0 file:bg-brand-soft file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand-strong`} />
        <p id="doc-file-hint" className={`mt-1.5 text-sm ${err("file") || tooBig ? "text-missed" : "text-muted"}`}>
          {tooBig ? `That file is too large. The limit is ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.` : err("file") ?? `PDF, PNG or JPEG, up to ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`}
        </p>
      </div>
      <button type="submit" disabled={pending || tooBig} className={btnPrimary}>{pending ? "Uploading…" : "Upload"}</button>
    </form>
  );
}

"use server";

import { createHash, randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "../auth/current-user";
import { allow } from "../limiter";
import { getRepository } from "../repository";
import { getObjectStore } from "./index";
import { buildStorageKey, MAX_DOCUMENT_BYTES, validateUpload } from "./validation";

export interface UploadState {
  error?: string;
  field?: "title" | "kind" | "file";
  values?: { title: string; kind: string };
}

const GENERIC = "Something went wrong on our side. Please try again.";

export async function uploadDocumentAction(_prev: UploadState, formData: FormData): Promise<UploadState> {
  const user = await requireUser();
  const values = { title: String(formData.get("title") ?? ""), kind: String(formData.get("kind") ?? "") };
  if (!allow(`upload:${user.id}`, 20, 60 * 60 * 1000)) {
    return { error: "You’ve uploaded a lot of files. Please wait a while and try again.", values };
  }
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Choose a file to upload.", field: "file", values };
  // Checked before reading the file into memory.
  if (file.size > MAX_DOCUMENT_BYTES) {
    return { error: `That file is too large. The limit is ${MAX_DOCUMENT_BYTES / 1024 / 1024} MB.`, field: "file", values };
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  const check = validateUpload({ ...values, fileName: file.name, bytes });
  if (!check.ok) return { error: check.error, field: check.field, values };

  const id = randomUUID();
  const storageKey = buildStorageKey(user.id, id, check.value.extension);
  const store = getObjectStore();
  try {
    await store.put(storageKey, bytes, check.value.contentType);
    try {
      await getRepository().createDocument({
        id,
        ownerId: user.id,
        title: check.value.title,
        kind: check.value.kind,
        originalName: check.value.originalName,
        contentType: check.value.contentType,
        size: check.value.size,
        sha256: createHash("sha256").update(bytes).digest("hex"),
        storageKey,
        sharedWithCareTeam: false,
        createdAt: new Date().toISOString(),
      });
    } catch (err) {
      await store.delete(storageKey).catch(() => undefined); // don't leave an unreachable object behind
      throw err;
    }
  } catch (err) {
    console.error("[documents] upload failed:", (err as { name?: string }).name);
    return { error: GENERIC, values };
  }
  revalidatePath("/documents");
  redirect("/documents?notice=document_uploaded");
}

export async function setDocumentSharedAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const shared = formData.get("shared") === "true";
  const repo = getRepository();
  // Owner-scoped: someone else's document id is simply not found.
  const doc = await repo.setDocumentShared(user.id, id, shared);
  if (doc) {
    await repo.appendAudit({
      patientId: user.id,
      actorId: user.id,
      actorName: user.name,
      action: shared ? "document_shared" : "document_unshared",
      detail: `${shared ? "Shared" : "Stopped sharing"} “${doc.title}” with the care team.`,
    });
  }
  revalidatePath("/documents");
}

export async function deleteDocumentAction(formData: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(formData.get("id") ?? "");
  const repo = getRepository();
  let notice = "document_deleted";
  try {
    const doc = await repo.getDocument(user.id, id);
    if (!doc) {
      notice = "missing_document";
    } else {
      // Object first: if this fails the record stays, so the user can retry and nothing is orphaned.
      await getObjectStore().delete(doc.storageKey);
      await repo.deleteDocument(user.id, id);
    }
  } catch (err) {
    console.error("[documents] delete failed:", (err as { name?: string }).name);
    notice = "error";
  }
  revalidatePath("/documents");
  redirect(`/documents?notice=${notice}`);
}

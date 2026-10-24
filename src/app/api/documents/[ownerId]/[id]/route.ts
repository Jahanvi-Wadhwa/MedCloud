import { createHash } from "node:crypto";
import { resolveAccess } from "../../../../../lib/access-core";
import { getCurrentUser } from "../../../../../lib/auth/current-user";
import { canViewDocument } from "../../../../../lib/documents/access";
import { getObjectStore } from "../../../../../lib/documents";
import { allow } from "../../../../../lib/limiter";
import { getRepository } from "../../../../../lib/repository";

const notFound = () => new Response("Not found", { status: 404, headers: { "Cache-Control": "no-store" } });

/**
 * The only way document bytes leave the server. There are no public or pre-signed URLs: every
 * request is authenticated and authorized here. Every kind of denial (no such document, not yours,
 * not shared with you, access revoked) is the same 404, so nothing is revealed about what exists.
 */
export async function GET(request: Request, { params }: { params: Promise<{ ownerId: string; id: string }> }) {
  const viewer = await getCurrentUser();
  if (!viewer) return new Response("Sign in required", { status: 401, headers: { "Cache-Control": "no-store" } });
  if (!allow(`download:${viewer.id}`, 300, 60 * 60 * 1000)) return new Response("Too many requests", { status: 429 });

  const { ownerId, id } = await params;
  const repo = getRepository();
  const [access, doc] = await Promise.all([resolveAccess(repo, viewer, ownerId), repo.getDocument(ownerId, id)]);
  if (!doc || !canViewDocument(access, doc)) return notFound();

  const bytes = await getObjectStore().get(doc.storageKey);
  if (!bytes) return notFound();
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) {
    console.error("[documents] integrity check failed for a stored object");
    return new Response("This file could not be verified.", { status: 500, headers: { "Cache-Control": "no-store" } });
  }

  if (access?.kind !== "self") {
    await repo
      .appendAudit({
        patientId: ownerId,
        actorId: viewer.id,
        actorName: viewer.name,
        action: "document_viewed",
        detail: `${viewer.name} opened “${doc.title}”.`,
      })
      .catch(() => undefined);
  }

  const asDownload = new URL(request.url).searchParams.get("download") === "1";
  // The stored name was sanitised at upload; encode it again for the header.
  const filename = encodeURIComponent(doc.originalName).replace(/['()]/g, escape);
  return new Response(bytes as BodyInit, {
    headers: {
      "Content-Type": doc.contentType,
      "Content-Length": String(bytes.length),
      "Content-Disposition": `${asDownload ? "attachment" : "inline"}; filename*=UTF-8''${filename}`,
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; sandbox",
      "Cache-Control": "private, no-store",
    },
  });
}

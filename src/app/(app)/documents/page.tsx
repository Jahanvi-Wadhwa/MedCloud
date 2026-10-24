import type { Metadata } from "next";
import { DocumentActions } from "../../../components/documents/DocumentActions";
import { UploadForm } from "../../../components/documents/UploadForm";
import { EmptyState, Notice, PageHeading } from "../../../components/ui";
import { requireUser } from "../../../lib/auth/current-user";
import { formatRecordedAt } from "../../../lib/dates";
import { getObjectStore } from "../../../lib/documents";
import { DOCUMENT_KINDS, humanSize } from "../../../lib/documents/validation";
import { getRepository } from "../../../lib/repository";
import { getTodayData } from "../../../lib/today";

export const instant = false;
export const metadata: Metadata = { title: "Documents — MedCloud", robots: { index: false } };

export default async function DocumentsPage({ searchParams }: PageProps<"/documents">) {
  const user = await requireUser();
  const sp = await searchParams;
  const notice = Array.isArray(sp.notice) ? sp.notice[0] : sp.notice;
  const { timeZone } = await getTodayData(user.id);
  const docs = (await getRepository().listDocuments(user.id)).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const store = getObjectStore();
  const label = (k: string) => DOCUMENT_KINDS.find((x) => x.value === k)?.label ?? k;

  return (
    <>
      <Notice code={notice} />
      <PageHeading title="Documents" subtitle="Keep prescriptions and medical reports in one private place. Only you can open them unless you share a document with your care team (the caregivers, doctors and pharmacists you’ve invited)." />

      <section aria-labelledby="upload-heading" className="rounded-lg border border-line bg-surface p-5">
        <h2 id="upload-heading" className="font-display text-xl text-ink">Upload a document</h2>
        <div className="mt-4"><UploadForm /></div>
      </section>

      <section aria-labelledby="list-heading" className="mt-8">
        <h2 id="list-heading" className="font-display text-2xl text-ink">Your documents</h2>
        {docs.length === 0 ? (
          <div className="mt-3"><EmptyState title="No documents yet">Upload a prescription or report above. Files are never public.</EmptyState></div>
        ) : (
          <ul className="mt-2 divide-y divide-line rounded-lg border border-line bg-surface px-4">
            {docs.map((d) => (
              <li key={d.id} className="flex flex-col gap-3 py-4 lg:flex-row lg:items-center lg:justify-between">
                <div className="min-w-0">
                  <p className="truncate font-medium text-ink">{d.title}</p>
                  <p className="text-sm text-muted">{label(d.kind)} · {d.originalName} · {humanSize(d.size)} · {formatRecordedAt(d.createdAt, timeZone)}</p>
                  <p className="mt-1 text-sm">
                    <span className={d.sharedWithCareTeam ? "text-brand-strong" : "text-muted"}>{d.sharedWithCareTeam ? "Shared with your care team" : "Private"}</span>
                    {" · "}
                    <a href={`/api/documents/${d.ownerId}/${d.id}`} target="_blank" rel="noopener" className="text-brand underline underline-offset-4">View</a>
                    {" · "}
                    <a href={`/api/documents/${d.ownerId}/${d.id}?download=1`} className="text-brand underline underline-offset-4">Download</a>
                  </p>
                </div>
                <DocumentActions id={d.id} title={d.title} shared={d.sharedWithCareTeam} />
              </li>
            ))}
          </ul>
        )}
      </section>
      <p className="mt-6 text-xs text-muted">
        Storage: {store.description}. MedCloud checks that files are really PDF, PNG or JPEG; it does not scan them for malware or read their contents.
      </p>
    </>
  );
}

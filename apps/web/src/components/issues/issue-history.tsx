"use client";
import type { IssueDetail, IssueHistorySummary } from "./model";
import { AttachmentRenderer } from "./attachment-renderer";
import { IssueTimestamp } from "./issue-timestamp";
import { ProofContent } from "./how-to-test";

export function IssueHistoryCounts({
  summary,
  showZero = false,
}: {
  summary?: IssueHistorySummary;
  showZero?: boolean;
}) {
  if (!summary) return null;
  const parts = [
    showZero || summary.returnedForFix > 0
      ? `${summary.returnedForFix} ${summary.returnedForFix === 1 ? "return" : "returns"} for fixing`
      : "",
    showZero || summary.sprints > 0
      ? `${summary.sprints} ${summary.sprints === 1 ? "sprint" : "sprints"}`
      : "",
  ].filter(Boolean);
  return parts.length ? (
    <span
      className="block text-xs text-muted"
      aria-label="Recorded issue counts"
    >
      {parts.join(" · ")}
    </span>
  ) : null;
}

export function IssueHistory({ detail }: { detail: IssueDetail }) {
  return (
    <section aria-label="Issue history" className="grid min-w-0 gap-4">
      {detail.proofHistory?.length ? (
        <section aria-label="Earlier test steps" className="grid gap-3">
          <h3 className="font-medium">Earlier test steps and proof</h3>
          {detail.proofHistory.map((p) => (
            <details key={p.id} className="rounded-xl border border-border p-3">
              <summary className="cursor-pointer text-sm">
                Saved copy {p.version} · <IssueTimestamp value={p.createdAt} />
              </summary>
              <div className="mt-3">
                <ProofContent proof={p} />
              </div>
            </details>
          ))}
        </section>
      ) : null}
      <IssueHistoryCounts summary={detail.issue.historySummary} showZero />
      <p className="text-xs text-muted">
        Oldest first. Only recorded moves are shown; earlier moves, names or
        people may not have been recorded.
      </p>
      {detail.history === undefined ? (
        <p className="text-sm text-muted">
          History is unavailable. Refresh to try again.
        </p>
      ) : detail.history.length ? (
        <ol className="grid gap-4">
          {detail.history.map((event) => (
            <li
              key={event._id}
              className="grid min-w-0 gap-2 border-b border-separator pb-4 last:border-0"
            >
              <p className="break-words text-sm font-medium">
                {event.kind === "sprint" ? "Sprint: " : "Status: "}
                {event.from} → {event.to}
              </p>
              <p className="text-xs text-muted">
                {event.actorName} ·{" "}
                <IssueTimestamp value={event.createdAt} label="Move recorded" />
              </p>
              {event.note ? (
                <p className="whitespace-pre-wrap break-words text-sm">
                  {event.note}
                </p>
              ) : null}
              {event.attachments.length ? (
                <AttachmentRenderer
                  attachments={event.attachments}
                  canDelete={false}
                  disabled={false}
                />
              ) : null}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-sm text-muted">
          No status or sprint moves recorded yet.
        </p>
      )}
    </section>
  );
}

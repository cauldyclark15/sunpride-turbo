"use client";
import { useRef, useState } from "react";
import { Button } from "@heroui/react";
import type { IssueAccess } from "./model";
import type { SprintDetail, SprintIssue } from "./planning-model";
import { reviewCsv } from "./planning-model";
import { useIssueCommand } from "./data";
import {
  ALLOWED_IMAGE_TYPES,
  ALLOWED_VIDEO_TYPES,
  errorMessage,
  MAX_TEXT_LENGTH,
} from "../../lib/issues";
import { uploadIssueFiles, selectedFileError } from "./attachment-picker";
import { AttachmentRenderer } from "./attachment-renderer";
import { IssueStatusPill } from "./issue-pills";
import { IssueTimestamp } from "./issue-timestamp";
import { IssueHistoryCounts } from "./issue-history";

export function downloadCsv(text: string, name: string) {
  const url = URL.createObjectURL(
    new Blob([text], { type: "text/csv;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}
export function ReviewIssue({
  issue,
  sprintId,
  access,
  onSaved,
  onOpen,
}: {
  issue: SprintIssue;
  sprintId: string;
  access: IssueAccess;
  onSaved: () => Promise<unknown>;
  onOpen: (number: number) => void;
}) {
  const [comment, setComment] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const cache = useRef(
    new Map<File, { storageId: string; fileName: string }>(),
  );
  const [error, setError] = useState("");
  const command = useIssueCommand("planning/review");
  const latest = issue.reviews[0];
  async function save(result: "pass" | "fail") {
    if (lock.current) return;
    const problem = selectedFileError(files, access.maxVideoBytes);
    if (problem) {
      setError(problem);
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const uploads = await uploadIssueFiles(
        files,
        undefined,
        cache.current,
        issue._id,
      );
      await command({ issueId: issue._id, sprintId, result, comment, uploads });
      setComment("");
      setFiles([]);
      if (fileInput.current) fileInput.current.value = "";
      cache.current.clear();
      await onSaved();
    } catch (e) {
      setError(errorMessage(e, "Could not save your check. Try again."));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <article
      aria-label={`Review ${issue.key}`}
      className="grid gap-3 rounded-xl border border-border bg-surface p-4"
    >
      <header className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          className="text-left text-sm font-medium hover:underline"
          onClick={() => onOpen(issue.number)}
        >
          <span className="mr-2 font-mono text-xs text-muted">{issue.key}</span>
          {issue.title}
        </button>
        <div className="flex items-center gap-2">
          <IssueStatusPill status={issue.status} />
          {latest ? (
            <span
              className={`text-sm font-medium ${latest.result === "pass" ? "text-success" : "text-danger"}`}
            >
              {latest.result === "pass" ? "Pass" : "Fail"}
            </span>
          ) : (
            <span className="text-xs text-muted">Not checked</span>
          )}
        </div>
      </header>
      <IssueHistoryCounts summary={issue.historySummary} />
      {latest ? (
        <div className="grid gap-2 rounded-lg bg-surface-secondary p-3">
          <p className="whitespace-pre-wrap break-words text-sm">
            {latest.comment}
          </p>
          <p className="text-xs text-muted">
            {latest.author} · <IssueTimestamp value={latest.createdAt} />
          </p>
          {latest.attachments.length ? (
            <AttachmentRenderer
              attachments={latest.attachments}
              canDelete={false}
              disabled={false}
            />
          ) : (
            <p className="text-xs text-muted">No proof attached</p>
          )}
        </div>
      ) : null}
      {issue.reviews.length > 1 ? (
        <details>
          <summary className="text-xs text-muted">
            Earlier checks ({issue.reviews.length - 1})
          </summary>
          {issue.reviews.slice(1).map((r) => (
            <div
              key={r.id}
              className="mt-3 grid gap-2 border-t border-border pt-2"
            >
              <p className="text-sm font-medium">
                {r.result === "pass" ? "Pass" : "Fail"}
              </p>
              <p className="whitespace-pre-wrap text-sm">{r.comment}</p>
              <p className="text-xs text-muted">
                {r.author} · <IssueTimestamp value={r.createdAt} />
              </p>
              <AttachmentRenderer
                attachments={r.attachments}
                canDelete={false}
                disabled={false}
              />
            </div>
          ))}
        </details>
      ) : null}
      {access.canWrite && !issue.archived ? (
        <div className="grid gap-3">
          <label className="grid gap-1 text-sm">
            Steps followed and result
            <textarea
              aria-label={`Steps followed and result for ${issue.key}`}
              rows={4}
              maxLength={MAX_TEXT_LENGTH}
              placeholder={
                "1. Open the page or app\n2. Follow the steps from the start\n3. Describe what happened"
              }
              value={comment}
              disabled={busy}
              onChange={(e) => setComment(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <label className="text-sm">
              Screen recording, screenshot or photo
              <input
                ref={fileInput}
                className="mt-1 block max-w-full text-xs"
                type="file"
                accept={[...ALLOWED_IMAGE_TYPES, ...ALLOWED_VIDEO_TYPES].join(
                  ",",
                )}
                multiple
                disabled={busy}
                onChange={(e) => setFiles(Array.from(e.target.files ?? []))}
              />
            </label>
            <div className="ml-auto flex gap-2">
              <Button
                variant="outline"
                isDisabled={busy}
                onPress={() => void save("fail")}
              >
                Fail — needs fix
              </Button>
              <Button
                variant="primary"
                isPending={busy}
                onPress={() => void save("pass")}
              >
                Pass
              </Button>
            </div>
          </div>
          <p className="text-xs text-muted">
            Pass marks this issue Done. Fail sends it to Needs fix with your
            steps and result. Add a recording or picture with either choice.
            Nothing is approved automatically.
          </p>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </article>
  );
}
export function SprintReviewPage({
  detail,
  access,
  onSaved,
  onOpen,
}: {
  detail: SprintDetail;
  access: IssueAccess;
  onSaved: () => Promise<unknown>;
  onOpen: (number: number) => void;
}) {
  const pass = detail.issues.filter((i) => i.reviews[0]?.result === "pass");
  const fail = detail.issues.filter((i) => i.reviews[0]?.result === "fail");
  const unchecked = detail.issues.length - pass.length - fail.length;
  return (
    <section aria-label="Sprint review" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">{detail.sprint.name} review</h2>
          <p className="mt-1 text-sm text-muted">
            {pass.length} passed · {fail.length} failed · {unchecked} not
            checked
          </p>
        </div>
        <div className="flex gap-2">
          <Button
            variant="outline"
            onPress={() =>
              downloadCsv(reviewCsv(detail), `${detail.sprint.name}-review.csv`)
            }
          >
            Export full review
          </Button>
          <Button variant="primary" onPress={() => window.print()}>
            Print summary
          </Button>
        </div>
      </div>
      {detail.sprint.description ? (
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Sprint scope</h3>
          <p className="whitespace-pre-wrap break-words text-sm">
            {detail.sprint.description}
          </p>
        </div>
      ) : null}
      <p className="text-sm text-muted">
        Follow the test from the start. Write the steps and what happened,
        attach a screen recording or picture, then choose Pass or Fail.
      </p>
      {detail.issues.length ? (
        detail.issues.map((issue) => (
          <ReviewIssue
            key={issue._id}
            issue={issue}
            sprintId={detail.sprint.id}
            access={access}
            onSaved={onSaved}
            onOpen={onOpen}
          />
        ))
      ) : (
        <p className="py-10 text-center text-muted">
          No issues in this sprint yet. Add some from the backlog.
        </p>
      )}
      <div className="issue-review-print hidden">
        <h1>Sunpride · {detail.sprint.name} review</h1>
        <p>
          {detail.sprint.startDate} to {detail.sprint.endDate}
        </p>
        <p>{detail.sprint.goal}</p>
        {detail.sprint.description ? (
          <>
            <h2>Sprint scope</h2>
            <p className="whitespace-pre-wrap">{detail.sprint.description}</p>
          </>
        ) : null}
        <h2>
          {pass.length} passed · {fail.length} failed · {unchecked} not checked
        </h2>
        <p>
          {detail.issues.length} issues ·{" "}
          {detail.issues.filter((i) => i.reviews[0]?.attachments.length).length}{" "}
          checks with proof
        </p>
        <h2>Needs attention</h2>
        {fail.length ? (
          fail.slice(0, 6).map((i) => (
            <p key={i._id}>
              <strong>{i.key}</strong> {i.title.slice(0, 130)}
              <br />
              {i.reviews[0]?.comment.slice(0, 160)}
            </p>
          ))
        ) : (
          <p>No failed checks recorded.</p>
        )}
        {fail.length > 6 ? (
          <p>
            {fail.length - 6} more failed checks are listed in the full review.
          </p>
        ) : null}
        <h2>Next step</h2>
        <p>
          {unchecked
            ? `Check the remaining ${unchecked} issues. `
            : "All issues have been checked. "}
          {fail.length ? "Fix and recheck the failed items. " : ""}At the end of
          the sprint, move unfinished work to the next sprint or backlog.
        </p>
        <p>
          Full notes, every issue and proof links: Issues → Sprint review →
          Export full review. Proof opens only for signed-in people who can see
          the issue.
        </p>
      </div>
    </section>
  );
}

"use client";
import { HowToTest, ProofContent } from "./how-to-test";
import { IssueReviewActions } from "./issue-review-actions";
import { Button } from "@heroui/react";
import type { IssueAccess } from "./model";
import type { SprintDetail, SprintIssue } from "./planning-model";
import { reviewColumns } from "./planning-model";
import { DataTable } from "../list-page/data-table";
import { useFreshRows } from "../list-page/fresh-rows";
import { formatDateTime } from "../../lib/format";
import { ISSUE_STATUS_LABELS } from "../../lib/issues";
import { AttachmentRenderer } from "./attachment-renderer";
import { IssueStatusPill } from "./issue-pills";
import { IssueTimestamp } from "./issue-timestamp";
import { IssueHistoryCounts } from "./issue-history";
import { IssueTestSigns } from "./issue-test-signs";
import { TestHelpFilter } from "./test-help-filter";
import { matchesTestHelp, testHelpCounts } from "./test-help";
import { useState } from "react";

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
  const latest = issue.reviews[0];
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
      <IssueTestSigns issue={issue} />
      {access.canWrite && !issue.archived ? (
        <IssueReviewActions
          issueId={issue._id}
          sprintId={sprintId}
          access={access}
          onSaved={onSaved}
        />
      ) : null}
      <HowToTest
        key={issue.proof?.version ?? 0}
        proof={issue.proof}
        title={`${issue.key} · ${issue.title}`}
        issueId={issue._id}
        access={access}
        archived={issue.archived}
        review={false}
      />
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
  const [proofFilter, setProofFilter] = useState("");
  const [chosen, setChosen] = useState("");
  const visible = detail.issues.filter((i) => matchesTestHelp(i, proofFilter));
  const pass = detail.issues.filter((i) => i.reviews[0]?.result === "pass");
  const fail = detail.issues.filter((i) => i.reviews[0]?.result === "fail");
  const unchecked = detail.issues.length - pass.length - fail.length;
  const open = visible.find((i) => i._id === chosen) ?? visible[0];
  const withId = (i: SprintIssue) => ({ ...i, id: i._id });
  const freshAll = useFreshRows(detail.issues.map(withId));
  const freshShown = useFreshRows(visible.map(withId));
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
          <Button variant="primary" onPress={() => window.print()}>
            Print summary
          </Button>
        </div>
      </div>
      {detail.sprint.description ? (
        <div className="grid gap-1">
          <h3 className="text-sm font-medium">Sprint work</h3>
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
        <div className="min-w-0 rounded-2xl border border-border bg-surface">
          <DataTable
            id="sprint-review"
            noun="issue"
            rows={visible.map(withId)}
            load={(signal, scope) =>
              scope === "all" ? freshAll(signal) : freshShown(signal)
            }
            downloadColumns={reviewColumns(detail)}
            onRow={(issue) => setChosen(issue._id)}
            filterPanel={{
              node: (
                <TestHelpFilter
                  value={proofFilter}
                  counts={testHelpCounts(detail.issues)}
                  onChange={setProofFilter}
                />
              ),
              active: proofFilter ? 1 : 0,
            }}
            externalFilters={
              proofFilter
                ? [
                    {
                      key: "proof",
                      label: "How to test: Chosen",
                      clear: () => setProofFilter(""),
                    },
                  ]
                : []
            }
            onClearExternal={() => setProofFilter("")}
            columns={[
              {
                key: "title",
                label: "Issue",
                primary: true,
                render: (i) => i.title,
              },
              { key: "key", label: "Number", render: (i) => i.key },
              {
                key: "status",
                label: "Status",
                filter: true,
                render: (i) => ISSUE_STATUS_LABELS[i.status],
              },
              {
                key: "result",
                label: "Result",
                filter: true,
                render: (i) =>
                  i.reviews[0]
                    ? i.reviews[0].result === "pass"
                      ? "Pass"
                      : "Fail"
                    : "Not checked",
              },
              {
                key: "assignee",
                label: "Assignee",
                filter: true,
                render: (i) => i.assigneeName ?? "Unassigned",
              },
              {
                key: "area",
                label: "Area",
                filter: true,
                render: (i) => i.area,
              },
              {
                key: "checkedBy",
                label: "Checked by",
                render: (i) => i.reviews[0]?.author ?? "Not checked",
              },
              {
                key: "checkedOn",
                label: "Checked on",
                sortValue: (i) => i.reviews[0]?.createdAt ?? null,
                render: (i) =>
                  i.reviews[0]
                    ? formatDateTime(i.reviews[0].createdAt)
                    : "Not checked",
              },
              {
                key: "next",
                label: "Next step",
                render: (i) =>
                  !i.reviews[0]
                    ? "Check it"
                    : i.reviews[0].result === "fail"
                      ? "Fix and check again"
                      : "Nothing to do",
              },
            ]}
          />
        </div>
      ) : (
        <p className="py-10 text-center text-muted">
          No issues in this sprint yet. Add some from the backlog.
        </p>
      )}
      {open ? (
        <ReviewIssue
          key={open._id}
          issue={open}
          sprintId={detail.sprint.id}
          access={access}
          onSaved={onSaved}
          onOpen={onOpen}
        />
      ) : null}
      <div className="issue-review-print hidden">
        {detail.issues.map((issue) => (
          <section className="issue-how-to-test" key={issue._id}>
            <h2>
              {issue.key} · {issue.title}
            </h2>
            {issue.proof ? (
              <ProofContent proof={issue.proof} />
            ) : (
              <p>
                How to test: steps have not been added yet. You can still test
                this issue.
              </p>
            )}
          </section>
        ))}
        <h1>Sunpride · {detail.sprint.name} review</h1>
        <p>
          {detail.sprint.startDate} to {detail.sprint.endDate}
        </p>
        <p>{detail.sprint.goal}</p>
        {detail.sprint.description ? (
          <>
            <h2>Sprint work</h2>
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
          Download. Proof opens only for signed-in people who can see the issue.
        </p>
      </div>
    </section>
  );
}

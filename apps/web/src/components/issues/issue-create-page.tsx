"use client";
import { Button } from "@heroui/react";
import { useIssueQuery, useIssueCommand } from "./data";
import type { IssueAssignee } from "./model";
import { Card, FormField, StatusPill } from "@sunpride/ui";

import { useRouter } from "next/navigation";
import { useRef, useState, type FormEvent } from "react";
import {
  DEFAULT_ISSUE_AREA,
  errorMessage,
  ISSUE_AREAS,
  ISSUE_PRIORITIES,
  MAX_SHORT_LENGTH,
  MAX_TEXT_LENGTH,
  MAX_TITLE_LENGTH,
  type IssuePriority,
} from "../../lib/issues";
import {
  IssueAccessState,
  IssuesBackLink,
  IssuesHeader,
  useIssueAccess,
} from "./issue-access";
import {
  AttachmentPicker,
  selectedFileError,
  uploadIssueFiles,
} from "./attachment-picker";
import { reportedFromDescription } from "../../config/beta";
import { IssueStatusPill } from "./issue-pills";
import { useFormTelemetry } from "../../lib/telemetry";
/** `from` is the page the tester was on when they chose "Report an issue". */
export function IssueCreatePage({ from }: { from?: string } = {}) {
  const { access, canRead, loading, error: accessError } = useIssueAccess();
  const { data: assignees } = useIssueQuery<IssueAssignee[]>(
    "assignees",
    canRead ? {} : null,
  );
  const createIssue = useIssueCommand<{ number: number }>("create");
  const router = useRouter();
  const [fields, setFields] = useState({
    title: "",
    description: reportedFromDescription(from),
    steps: "",
    actual: "",
    expected: "",
    area: "",
    priority: "medium",
    assignee: "",
    externalRef: "",
    milestone: "",
  });
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const uploadCache = useRef(
    new Map<File, { storageId: string; fileName: string }>(),
  );
  const [error, setError] = useState("");
  const formTelemetry = useFormTelemetry("issue_report", {
    values: { ...fields, attachments: files.length ? "yes" : "" },
    required: ["title"],
  });
  function field(name: keyof typeof fields, value: string) {
    setFields((current) => ({ ...current, [name]: value }));
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!access?.canWrite || submitting.current) return;
    const problem = selectedFileError(files, access.maxVideoBytes);
    if (!fields.title.trim() || problem) {
      if (problem) formTelemetry.fieldError("attachments", "invalid_file");
      formTelemetry.submitted(
        "validation_failed",
        fields.title.trim() ? [] : ["title"],
      );
      setError(problem ?? "Add an issue title");
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const uploads = await uploadIssueFiles(
        files,
        undefined,
        uploadCache.current,
      );
      const result = await formTelemetry.run(() =>
        createIssue({
          title: fields.title.trim(),
          description: fields.description.trim() || undefined,
          steps: fields.steps.trim() || undefined,
          actual: fields.actual.trim() || undefined,
          expected: fields.expected.trim() || undefined,
          area: fields.area || DEFAULT_ISSUE_AREA,
          priority: fields.priority as IssuePriority,
          assigneeId: (access.canTriage && fields.assignee
            ? fields.assignee
            : undefined) as string | undefined,
          externalRef: fields.externalRef.trim() || undefined,
          milestone: fields.milestone.trim() || undefined,
          uploads,
        }),
      );
      router.push(`/issues/${result.number}`);
    } catch (caught) {
      setError(errorMessage(caught, "Could not save the issue. Try again."));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  if (!canRead || !access?.canWrite)
    return <IssueAccessState loading={loading} error={accessError} />;
  return (
    <form {...formTelemetry.bind} onSubmit={submit} className="grid gap-4">
      <IssuesBackLink />
      <IssuesHeader
        title="New issue"
        actions={<StatusPill>New issue · Backlog</StatusPill>}
      />
      {error ? (
        <p role="alert" className="text-[13px] text-danger">
          {error}
        </p>
      ) : null}
      <fieldset
        disabled={busy}
        className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_360px]"
      >
        <div className="grid min-w-0 gap-4">
          <Card label="Issue summary">
            <div className="grid gap-4">
              <FormField label="Title *">
                <input
                  required
                  maxLength={MAX_TITLE_LENGTH}
                  value={fields.title}
                  onChange={(event) => field("title", event.target.value)}
                  placeholder="Briefly describe what is wrong"
                />
              </FormField>
              <FormField label="Description">
                <textarea
                  rows={5}
                  maxLength={MAX_TEXT_LENGTH}
                  value={fields.description}
                  onChange={(event) => field("description", event.target.value)}
                  placeholder="Impact and context"
                />
              </FormField>
            </div>
          </Card>
          <Card label="Reproduction and verification">
            <div className="grid gap-4">
              <FormField label="Steps to reproduce">
                <textarea
                  rows={5}
                  maxLength={MAX_TEXT_LENGTH}
                  value={fields.steps}
                  onChange={(event) => field("steps", event.target.value)}
                  placeholder={
                    "1. Open the affected page\n2. Perform the action\n3. Observe the result"
                  }
                />
              </FormField>
              <div className="grid gap-4 md:grid-cols-2">
                <FormField label="Actual behavior">
                  <textarea
                    rows={4}
                    maxLength={MAX_TEXT_LENGTH}
                    value={fields.actual}
                    onChange={(event) => field("actual", event.target.value)}
                    placeholder="What currently happens?"
                  />
                </FormField>
                <FormField label="Expected behavior">
                  <textarea
                    rows={4}
                    maxLength={MAX_TEXT_LENGTH}
                    value={fields.expected}
                    onChange={(event) => field("expected", event.target.value)}
                    placeholder="What should happen instead?"
                  />
                </FormField>
              </div>
            </div>
          </Card>
          <Card label="Attachments">
            <AttachmentPicker
              files={files}
              onChange={setFiles}
              maxVideoBytes={access.maxVideoBytes}
              disabled={busy}
            />
          </Card>
        </div>
        <aside className="min-w-0">
          <Card label="Issue settings">
            <div className="grid gap-4">
              <FormField
                label="Area (optional)"
                hint="Blank files under Others"
              >
                <select
                  value={fields.area}
                  onChange={(event) => field("area", event.target.value)}
                >
                  <option value="">No area selected</option>
                  {ISSUE_AREAS.map((area) => (
                    <option key={area}>{area}</option>
                  ))}
                </select>
              </FormField>
              <FormField label="Priority">
                <select
                  value={fields.priority}
                  onChange={(event) => field("priority", event.target.value)}
                >
                  {ISSUE_PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {priority.charAt(0).toUpperCase() + priority.slice(1)}
                    </option>
                  ))}
                </select>
              </FormField>
              {access.canTriage ? (
                <FormField label="Assignee">
                  <select
                    value={fields.assignee}
                    onChange={(event) => field("assignee", event.target.value)}
                  >
                    <option value="">Unassigned</option>
                    {assignees?.map((person) => (
                      <option key={person._id} value={person._id}>
                        {person.name}
                      </option>
                    ))}
                  </select>
                </FormField>
              ) : null}
              <FormField label="Reference">
                <input
                  maxLength={MAX_SHORT_LENGTH}
                  value={fields.externalRef}
                  onChange={(event) => field("externalRef", event.target.value)}
                  placeholder="#123 or SOP-004"
                />
              </FormField>
              <FormField label="Milestone">
                <input
                  maxLength={MAX_SHORT_LENGTH}
                  value={fields.milestone}
                  onChange={(event) => field("milestone", event.target.value)}
                  placeholder="Optional milestone"
                />
              </FormField>
              <div className="grid gap-2 rounded-xl bg-surface-secondary p-3">
                <p className="text-[11px] uppercase tracking-wide text-muted">
                  Starting status
                </p>
                <IssueStatusPill status="draft" />
                <p className="text-[12px] text-muted">
                  Reporter, number and times are recorded automatically.
                </p>
              </div>
            </div>
          </Card>
        </aside>
      </fieldset>
      <footer className="sticky bottom-0 z-10 flex flex-wrap items-center justify-between gap-3 border-t border-separator bg-surface/95 py-4 backdrop-blur">
        <p className="text-[13px] text-muted">
          Fields marked with * are required.
        </p>
        <div className="flex gap-2">
          <Button
            type="button"
            variant="outline"
            isDisabled={busy}
            onPress={() => router.push("/issues")}
          >
            Cancel
          </Button>
          <Button type="submit" variant="primary" isPending={busy}>
            Save
          </Button>
        </div>
      </footer>
    </form>
  );
}

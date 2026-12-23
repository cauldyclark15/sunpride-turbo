"use client";
import { useRef, useState } from "react";
import { Button } from "@heroui/react";
import type { IssueAccess } from "./model";
import { useIssueCommand } from "./data";
import {
  AttachmentPicker,
  selectedFileError,
  uploadIssueFiles,
} from "./attachment-picker";
import { errorMessage } from "../../lib/issues";

/** One review action for the issue page, side panel and sprint review. */
export function IssueReviewActions({
  issueId,
  sprintId,
  access,
  onSaved,
}: {
  issueId: string;
  sprintId?: string;
  access: IssueAccess;
  onSaved?: () => Promise<unknown>;
}) {
  const command = useIssueCommand("planning/review");
  const [choice, setChoice] = useState<"pass" | "fail" | null>(null);
  const [note, setNote] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const cache = useRef(
    new Map<File, { storageId: string; fileName: string }>(),
  );
  async function save() {
    if (!choice || lock.current) return;
    if (choice === "fail" && !note.trim()) {
      setError("Tell us what went wrong.");
      return;
    }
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
        issueId,
      );
      await command({
        issueId,
        ...(sprintId ? { sprintId } : {}),
        result: choice,
        comment: note,
        uploads,
      });
      setChoice(null);
      setNote("");
      setFiles([]);
      cache.current.clear();
      await onSaved?.();
    } catch (e) {
      setError(errorMessage(e, "Could not save your check. Try again."));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  return (
    <div className="issue-proof-controls grid min-w-0 gap-3 print:hidden">
      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          isDisabled={busy}
          onPress={() => {
            setChoice("pass");
            setError("");
          }}
        >
          Pass
        </Button>
        <Button
          variant="outline"
          isDisabled={busy}
          onPress={() => {
            setChoice("fail");
            setError("");
          }}
        >
          Fail — needs fix
        </Button>
      </div>
      {choice ? (
        <div
          className="grid gap-3 rounded-xl border border-border p-3"
          aria-label="Your test result"
        >
          <p className="text-sm">
            {choice === "pass"
              ? "Pass marks this issue Done."
              : "Fail sends this issue to Needs fix."}{" "}
            Nothing is approved until you save.
          </p>
          <label className="grid gap-1 text-sm">
            Steps followed and result
            {choice === "fail" ? (
              <span className="text-xs text-muted">What went wrong?</span>
            ) : null}
            <textarea
              rows={3}
              value={note}
              disabled={busy}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <p className="text-xs text-muted">
            Nothing is approved automatically. Choose Pass or Fail, then save
            your result.
          </p>
          <p className="text-xs text-muted">
            Screen recording, screenshot or photo
          </p>
          <AttachmentPicker
            files={files}
            onChange={setFiles}
            maxVideoBytes={access.maxVideoBytes}
            disabled={busy}
          />
          <div className="flex flex-wrap gap-2">
            <Button
              variant="primary"
              isPending={busy}
              onPress={() => void save()}
            >
              Save {choice === "pass" ? "Pass" : "Fail"}
            </Button>
            <Button
              variant="outline"
              isDisabled={busy}
              onPress={() => {
                setChoice(null);
                setError("");
              }}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}

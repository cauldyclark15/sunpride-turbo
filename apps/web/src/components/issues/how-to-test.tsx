"use client";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { Button } from "@heroui/react";
import type { IssueAccess, IssueProof } from "./model";
import { useIssueCommand } from "./data";
import {
  AttachmentPicker,
  selectedFileError,
  uploadIssueFiles,
} from "./attachment-picker";
import { errorMessage } from "../../lib/issues";
import { IssueTimestamp } from "./issue-timestamp";
import { IssueReviewActions } from "./issue-review-actions";
import "./proof.css";

function ProofFile({ file }: { file: IssueProof["files"][number] }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <figure className="issue-proof-file min-w-0 break-inside-avoid rounded-xl border border-border p-3">
      {file.url ? (
        <>
          {file.kind === "image" ? (
            <button
              type="button"
              className="block w-full"
              aria-label={`Open ${file.fileName} large`}
              onClick={() => dialog.current?.showModal()}
            >
              <Image
                src={file.url}
                alt={file.fileName}
                unoptimized
                width={800}
                height={450}
                className="max-h-64 w-full object-contain"
              />
            </button>
          ) : file.kind === "video" ? (
            <video
              aria-label={file.fileName}
              controls
              preload="metadata"
              playsInline
              src={file.url}
              className="max-h-80 w-full"
            />
          ) : null}
          <button
            type="button"
            className="mt-2 text-sm text-accent underline print:hidden"
            onClick={() => dialog.current?.showModal()}
          >
            Open large
          </button>
          <dialog
            ref={dialog}
            aria-label={file.fileName}
            className="issue-proof-viewer"
            onClick={(e) => {
              if (e.target === e.currentTarget) dialog.current?.close();
            }}
            onClose={() => {
              dialog.current?.querySelector("video")?.pause();
            }}
          >
            <Button variant="outline" onPress={() => dialog.current?.close()}>
              Close picture or recording
            </Button>
            {file.kind === "image" ? (
              <Image
                src={file.url}
                alt={file.fileName}
                unoptimized
                width={1600}
                height={1000}
                className="max-h-[80dvh] w-full object-contain"
              />
            ) : file.kind === "video" ? (
              <video
                controls
                playsInline
                preload="metadata"
                src={file.url}
                className="max-h-[80dvh] w-full"
              />
            ) : (
              <a href={file.url} target="_blank" rel="noreferrer">
                Open document
              </a>
            )}
          </dialog>
        </>
      ) : (
        <p className="text-sm text-muted">
          Picture or recording unavailable. You can still test this issue.
        </p>
      )}
      <figcaption className="mt-2 whitespace-pre-wrap break-words text-sm">
        {file.fileName}
      </figcaption>
      {file.kind === "video" ? (
        <p className="hidden print:block">
          Recording: open this issue on the website to play it.
        </p>
      ) : null}
    </figure>
  );
}
export function ProofContent({ proof }: { proof: IssueProof }) {
  return (
    <div className="grid min-w-0 gap-4 break-words text-sm">
      {proof.summary ? (
        <p className="whitespace-pre-wrap font-medium">{proof.summary}</p>
      ) : null}
      <p>
        {proof.where || "Website"}
        {proof.sign_in ? ` · Sign in as ${proof.sign_in}` : ""}
      </p>
      {proof.before_you_start.length ? (
        <div>
          <h4 className="mb-1 font-medium">Before you start</h4>
          <ul className="list-disc space-y-1 pl-5">
            {proof.before_you_start.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {proof.steps.length ? (
        <ol aria-label="Test steps" className="list-decimal space-y-2 pl-5">
          {proof.steps.map((s, i) => (
            <li key={i}>{s}</li>
          ))}
        </ol>
      ) : (
        <p className="text-muted">
          Test steps have not been added yet. You can still test this issue.
        </p>
      )}
      {proof.expected.length ? (
        <div>
          <h4 className="mb-1 font-medium">What you should see for a Pass</h4>
          <ul className="list-disc space-y-1 pl-5">
            {proof.expected.map((s, i) => (
              <li key={i}>{s}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {proof.files.length ? (
        <div
          className="grid min-w-0 gap-3"
          aria-label="Our pictures and recordings"
        >
          {proof.files.map((f, i) => (
            <ProofFile key={`${i}-${f._id}`} file={f} />
          ))}
        </div>
      ) : (
        <p className="text-muted">No pictures or recordings added yet.</p>
      )}
      {proof.tested_on ? (
        <p>
          <strong>Our team tested:</strong> {proof.tested_on}
        </p>
      ) : null}
      {proof.not_shown ? (
        <p>
          <strong>Not shown:</strong> {proof.not_shown}
        </p>
      ) : null}
      {proof.if_fails ? (
        <p>
          <strong>If it fails:</strong> {proof.if_fails}
        </p>
      ) : null}
      <p className="text-xs text-muted">
        Saved copy {proof.version} · {proof.author} ·{" "}
        <IssueTimestamp value={proof.createdAt} />
      </p>
    </div>
  );
}
function ProofEditor({
  proof,
  issueId,
  access,
  onCancel,
}: {
  proof?: IssueProof | null;
  issueId: string;
  access: IssueAccess;
  onCancel: () => void;
}) {
  const command = useIssueCommand("proof/save");
  const [fields, setFields] = useState({
    summary: proof?.summary ?? "",
    where: proof?.where || "Website",
    sign_in: proof?.sign_in ?? "",
    before_you_start: proof?.before_you_start.join("\n") ?? "",
    steps: proof?.steps.join("\n") ?? "",
    expected: proof?.expected.join("\n") ?? "",
    if_fails: proof?.if_fails ?? "",
    tested_on: proof?.tested_on ?? "",
    not_shown: proof?.not_shown ?? "",
  });
  const [retained, setRetained] = useState(
    proof?.files.map((f) => ({ attachmentId: f._id, name: f.fileName })) ?? [],
  );
  const [files, setFiles] = useState<File[]>([]);
  const [captions, setCaptions] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const lock = useRef(false);
  const cache = useRef(
    new Map<File, { storageId: string; fileName: string }>(),
  );
  async function save() {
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
        issueId,
      );
      await command({
        issueId,
        baseVersion: proof?.version ?? 0,
        entry: {
          ...fields,
          before_you_start: fields.before_you_start.split("\n"),
          steps: fields.steps.split("\n"),
          expected: fields.expected.split("\n"),
          files: [
            ...retained,
            ...uploads.map((u, i) => ({
              storageId: u.storageId,
              name: captions[String(i)] || files[i]?.name || u.fileName,
            })),
          ],
        },
      });
      onCancel();
    } catch (e) {
      setError(errorMessage(e, "Could not save the test steps. Try again."));
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  const labels = {
    summary: "What changed",
    sign_in: "Sign in as",
    before_you_start: "Before you start — one item per line",
    steps: "Steps — one action per line",
    expected: "What you should see — one result per line",
    if_fails: "If it fails",
    tested_on: "When and where our team tested",
    not_shown: "Anything the proof does not show",
  };
  return (
    <form
      className="grid gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        <label className="grid gap-1 text-sm">
          Where to test
          <select
            value={fields.where}
            onChange={(e) => setFields({ ...fields, where: e.target.value })}
          >
            {["Website", "Field app", "Website and Field app"].map((w) => (
              <option key={w}>{w}</option>
            ))}
          </select>
        </label>
        {Object.entries(labels).map(([key, label]) => (
          <label key={key} className="grid gap-1 text-sm">
            {label}
            <textarea
              rows={key === "steps" ? 5 : 2}
              value={fields[key as keyof typeof fields]}
              onChange={(e) => setFields({ ...fields, [key]: e.target.value })}
            />
          </label>
        ))}
        <p className="text-xs text-muted">
          Pictures and recordings stay in this order. Earlier steps and proof
          are kept in History.
        </p>
        {retained.map((f, i) => (
          <div
            className="flex min-w-0 flex-wrap items-center gap-2"
            key={`${i}-${f.attachmentId}`}
          >
            <label className="grid min-w-0 flex-1 gap-1 text-sm">
              Picture or recording {i + 1}
              <input
                value={f.name}
                onChange={(e) =>
                  setRetained(
                    retained.map((r, n) =>
                      n === i ? { ...r, name: e.target.value } : r,
                    ),
                  )
                }
              />
            </label>
            <Button
              variant="outline"
              isDisabled={!i}
              onPress={() =>
                setRetained(
                  retained.map((r, n) =>
                    n === i - 1 ? f : n === i ? retained[i - 1]! : r,
                  ),
                )
              }
            >
              Move up
            </Button>
            <Button
              variant="outline"
              onPress={() => setRetained(retained.filter((_, n) => n !== i))}
            >
              Remove from current proof
            </Button>
          </div>
        ))}
        <AttachmentPicker
          files={files}
          onChange={(next) => {
            setFiles(next);
            setCaptions({});
          }}
          maxVideoBytes={access.maxVideoBytes}
          disabled={busy}
        />
        {files.map((f, i) => (
          <label key={i} className="grid gap-1 text-sm">
            Caption for picture or recording {retained.length + i + 1}
            <input
              value={captions[String(i)] ?? f.name}
              onChange={(e) =>
                setCaptions({ ...captions, [i]: e.target.value })
              }
            />
          </label>
        ))}
      </fieldset>
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="primary" isPending={busy}>
          Save test steps
        </Button>
        <Button variant="outline" isDisabled={busy} onPress={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
export function HowToTest({
  proof,
  title,
  issueId,
  access,
  archived = false,
  review = true,
  anchorId,
}: {
  anchorId?: string;
  proof?: IssueProof | null;
  title?: string;
  issueId: string;
  access: IssueAccess;
  archived?: boolean;
  review?: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const printTarget = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!anchorId) return;
    const jump = () => {
      if (window.location.hash === `#${anchorId}`)
        printTarget.current?.scrollIntoView({ block: "start" });
    };
    jump();
    window.addEventListener("hashchange", jump);
    return () => window.removeEventListener("hashchange", jump);
  }, [anchorId]);
  return (
    <div
      ref={printTarget}
      id={anchorId ?? `how-to-test-${issueId}`}
      className="issue-how-to-test grid min-w-0 gap-3 scroll-mt-6"
    >
      {review && access.canWrite && !archived ? (
        <IssueReviewActions issueId={issueId} access={access} />
      ) : null}
      {editing ? (
        <section
          aria-label="Edit how to test"
          className="rounded-xl border border-border p-4"
        >
          <ProofEditor
            proof={proof}
            issueId={issueId}
            access={access}
            onCancel={() => setEditing(false)}
          />
        </section>
      ) : proof && (proof.steps.length > 0 || proof.files.length > 0) ? (
        <section
          aria-label="How to test"
          className="grid min-w-0 gap-3 rounded-xl border border-border p-4"
        >
          {title ? (
            <p className="hidden print:block text-sm font-medium">{title}</p>
          ) : null}
          <header className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-lg font-semibold">How to test</h2>
            <Button
              className="print:hidden"
              variant="outline"
              onPress={() => {
                printTarget.current?.classList.add("issue-proof-print-target");
                try {
                  window.print();
                } finally {
                  printTarget.current?.classList.remove(
                    "issue-proof-print-target",
                  );
                }
              }}
            >
              Print test steps
            </Button>
          </header>
          <ProofContent proof={proof} />
        </section>
      ) : (
        <p className="text-sm text-muted">
          How to test: steps have not been added yet. You can still test this
          issue.
        </p>
      )}
      {!editing && access.canTriage && !archived ? (
        <Button
          variant="outline"
          className="issue-proof-controls w-fit print:hidden"
          onPress={() => setEditing(true)}
        >
          {proof ? "Edit test steps and proof" : "Add test steps and proof"}
        </Button>
      ) : null}
    </div>
  );
}

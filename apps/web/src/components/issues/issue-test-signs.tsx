import Link from "next/link";
import type { Issue } from "./model";

function SignIcon({
  kind,
}: {
  kind: "guide" | "picture" | "recording" | "file";
}) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-4 shrink-0"
    >
      {kind === "guide" ? (
        <>
          <path d="M12 5c-3-2-6-2-9-1v15c3-1 6-1 9 1 3-2 6-2 9-1V4c-3-1-6-1-9 1Z" />
          <path d="M12 5v15" />
        </>
      ) : kind === "picture" ? (
        <>
          <rect x="3" y="4" width="18" height="16" rx="2" />
          <circle cx="8" cy="9" r="1.5" />
          <path d="m3 17 5-4 4 3 4-5 5 6" />
        </>
      ) : kind === "recording" ? (
        <>
          <rect x="3" y="5" width="13" height="14" rx="2" />
          <path d="m16 10 5-3v10l-5-3" />
        </>
      ) : (
        <path d="m8 13 7-7a3 3 0 0 1 4 4L9 20a5 5 0 0 1-7-7L12 3" />
      )}
    </svg>
  );
}
export function IssueTestSigns({
  issue,
}: {
  issue: Pick<
    Issue,
    | "number"
    | "hasTestSteps"
    | "screenshotCount"
    | "recordingCount"
    | "fileCount"
  >;
}) {
  const signs: {
    kind: "guide" | "picture" | "recording" | "file";
    label: string;
  }[] = [];
  if (issue.hasTestSteps) signs.push({ kind: "guide", label: "Guide" });
  if (issue.screenshotCount)
    signs.push({
      kind: "picture",
      label: `Screenshots ${issue.screenshotCount}`,
    });
  if (issue.recordingCount)
    signs.push({
      kind: "recording",
      label: `Recording ${issue.recordingCount}`,
    });
  if (issue.fileCount)
    signs.push({ kind: "file", label: `Files ${issue.fileCount}` });
  return (
    <div
      className="flex min-w-0 flex-wrap gap-1.5 py-1 text-xs"
      aria-label="Test help"
    >
      {(signs.length
        ? signs
        : [{ kind: "guide" as const, label: "No guide yet" }]
      ).map((sign) => (
        <Link
          key={sign.kind}
          href={`/issues/${issue.number}#how-to-test`}
          prefetch={false}
          draggable={false}
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-2 py-1 no-underline hover:bg-surface-secondary focus-visible:outline-2 focus-visible:outline-accent ${signs.length ? "border-border text-foreground" : "border-transparent text-muted"}`}
        >
          <SignIcon kind={sign.kind} />
          {sign.label}
        </Link>
      ))}
    </div>
  );
}

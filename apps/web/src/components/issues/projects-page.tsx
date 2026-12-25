"use client";
import {
  useDeferredValue,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Button } from "@heroui/react";
import { useUrlParam, useUrlTab } from "../../lib/use-url-tab";
import { useLive } from "../../lib/api";
import {
  errorMessage,
  ISSUE_AREAS,
  ISSUE_PRIORITIES,
  ISSUE_STATUS_LABELS,
  ISSUE_STATUSES,
  ISSUE_FILE_COLUMNS,
  type IssueStatus,
} from "../../lib/issues";
import { IssueAccessState, IssuesHeader, useIssueAccess } from "./issue-access";
import { useIssueCommand, useIssueQuery } from "./data";
import type { IssueCard } from "./model";
import type { Planning, Sprint, SprintDetail, Wave } from "./planning-model";
import { issueShortcut, progress } from "./planning-model";
import { SprintEditor, SprintSummary, WaveEditor } from "./sprint-summary";
import { SprintReviewPage } from "./sprint-review";
import { TableDownloadButton } from "../list-page/table-download";
import { ReportFilters } from "../list-page/report-filters";
import { useFreshRows } from "../list-page/fresh-rows";
import { IssuesBoard } from "./issues-board";
import { IssuesPage } from "./issues-page";
import { IssueDetailPage } from "./issue-detail-page";
import { IssuePriorityPill, IssueStatusPill } from "./issue-pills";
import { IssueHistoryCounts } from "./issue-history";
import { IssueTestSigns } from "./issue-test-signs";
import { TestHelpFilter } from "./test-help-filter";
import { matchesTestHelp, testHelpCounts } from "./test-help";
import { formatDate } from "../../lib/format";
import "./planning.css";

const sections = [
  "current",
  "backlog",
  "upcoming",
  "past",
  "waves",
  "all",
  "review",
  "advanced",
] as const;
const labels = {
  current: "Current sprint",
  backlog: "Backlog",
  upcoming: "Upcoming sprint",
  past: "Past sprints",
  waves: "Waves",
  all: "All issues",
  review: "Sprint review",
  advanced: "More filters",
};
const views = ["list", "board"] as const;
export function IssuePanel({
  number,
  children,
  onClose,
}: {
  number: string;
  children?: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="issue-side-panel"
      aria-label="Issue details"
      onCancel={onClose}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          const r = e.currentTarget.getBoundingClientRect();
          if (e.clientX < r.left) onClose();
        }
      }}
    >
      <div className="mb-4 flex items-center justify-between border-b border-border pb-3">
        <a className="text-sm underline" href={`/issues/${number}`}>
          Open full page
        </a>
        <Button variant="outline" onPress={onClose}>
          Close
        </Button>
      </div>
      {children}
      <IssueDetailPage number={number} />
    </dialog>
  );
}
export function PlanningList({
  issues,
  onOpen,
  onAdd,
  busy = false,
}: {
  issues: IssueCard[];
  onOpen: (n: number) => void;
  onAdd?: (i: IssueCard) => void;
  busy?: boolean;
}) {
  const [page, setPage] = useState(1);
  const pages = Math.max(1, Math.ceil(issues.length / 30));
  const current = Math.min(page, pages);
  return (
    <section
      aria-label="Project issue list"
      className="min-w-0 rounded-xl border border-border bg-surface"
    >
      <div className="overflow-x-auto">
        <div className="divide-y divide-border">
          {issues.slice((current - 1) * 30, current * 30).map((i) => (
            <div
              key={i._id}
              draggable={Boolean(onAdd) && !busy}
              onDragStart={(e) => {
                e.dataTransfer.setData("text/plain", i._id);
                e.dataTransfer.effectAllowed = "move";
              }}
              className="grid min-h-12 grid-cols-[auto_minmax(0,1fr)] items-center gap-3 p-3 hover:bg-surface-secondary sm:flex"
            >
              <IssuePriorityPill priority={i.priority} />
              <button
                className="flex min-w-0 flex-1 items-center gap-3 text-left text-sm"
                type="button"
                onClick={() => onOpen(i.number)}
              >
                <span className="shrink-0 font-mono text-xs text-muted">
                  {i.key}
                </span>
                <span className="min-w-0">
                  <span className="block break-words" title={i.title}>
                    {i.title}
                  </span>
                  <IssueHistoryCounts summary={i.historySummary} />
                </span>
              </button>
              <div className="col-span-2 sm:max-w-64">
                <IssueTestSigns issue={i} />
              </div>
              <span className="hidden text-xs text-muted xl:inline">
                {i.area}
              </span>
              <IssueStatusPill status={i.status} />
              {onAdd ? (
                <Button
                  variant="outline"
                  size="sm"
                  isDisabled={busy}
                  onPress={() => onAdd(i)}
                >
                  Add to sprint
                </Button>
              ) : null}
            </div>
          ))}
          {!issues.length ? (
            <p className="p-8 text-sm text-muted">
              No issues here. Change the filters or add an issue.
            </p>
          ) : null}
        </div>
      </div>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2 border-t border-border p-3 text-xs text-muted">
          <span>
            {issues.length} issues · Page {current} of {pages}
          </span>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              isDisabled={current === 1}
              onPress={() => setPage(current - 1)}
            >
              Previous
            </Button>
            <Button
              variant="outline"
              size="sm"
              isDisabled={current === pages}
              onPress={() => setPage(current + 1)}
            >
              Next
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
export function ProjectIssuesPage() {
  const { access, canRead, loading, error: accessError } = useIssueAccess();
  const router = useRouter();
  const [section, setSection] = useUrlTab(sections, "current", "section");
  const [view, setView] = useUrlTab(views, "list", "view");
  const [sprintParam, setSprint] = useUrlParam("sprint");
  const [waveParam, setWave] = useUrlParam("wave");
  const [opened, setOpened] = useUrlParam("issue");
  const [search, setSearch] = useState("");
  const deferred = useDeferredValue(search.trim().toLowerCase());
  const searchRef = useRef<HTMLInputElement>(null);
  const focusSearch = useRef(false);
  const [area, setArea] = useState("");
  const [priority, setPriority] = useState("");
  const [reporter, setReporter] = useState("");
  const [proofFilter, setProofFilter] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const [error, setError] = useState("");
  const [editingSprint, setEditingSprint] = useState<Sprint | "new" | null>(
    null,
  );
  const [editingWave, setEditingWave] = useState<Wave | "new" | null>(null);
  const query = useIssueQuery<Planning>("planning", canRead ? {} : null);
  const data = query.data;
  const today = data?.today ?? "";
  const current = data?.sprints
    .filter((s) => !s.closedAt && s.startDate <= today && s.endDate >= today)
    .at(-1);
  const upcoming =
    data?.sprints.filter((s) => !s.closedAt && s.startDate > today) ?? [];
  const past =
    data?.sprints.filter((s) => s.closedAt || s.endDate < today) ?? [];
  const choices =
    section === "upcoming"
      ? upcoming
      : section === "past"
        ? past
        : (data?.sprints ?? []);
  const sprint =
    section === "current"
      ? current
      : (choices.find((s) => s.id === sprintParam) ??
        (section === "upcoming"
          ? upcoming[0]
          : section === "past"
            ? past.at(-1)
            : (current ?? choices[0])));
  const wave =
    data?.waves.find((w) => w.id === waveParam) ??
    (section === "waves" ? data?.waves[0] : undefined);
  const sprintQuery = useIssueQuery<SprintDetail>(
    "sprint",
    canRead &&
      sprint &&
      ["current", "upcoming", "past", "review"].includes(section)
      ? { id: sprint.id }
      : null,
  );
  const assign = useIssueCommand("planning/assign");
  const move = useIssueCommand("move");
  const saveSprint = useIssueCommand("planning/saveSprint");
  const saveWave = useIssueCommand("planning/saveWave");
  const closeSprint = useIssueCommand("planning/closeSprint");
  useLive(canRead ? ["issues"] : [], [["issues"]]);
  useEffect(() => {
    function keydown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const editing = Boolean(
        target?.closest(
          "input,textarea,select,[contenteditable=true],[role=textbox],dialog",
        ),
      );
      const action = issueShortcut(e, editing, Boolean(access?.canWrite));
      if (action) {
        e.preventDefault();
        if (action === "search") {
          if (searchRef.current) searchRef.current.focus();
          else {
            focusSearch.current = true;
            setSection("all");
          }
        } else router.push("/issues/new");
      }
    }
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  }, [access?.canWrite, router, setSection]);
  useEffect(() => {
    if (focusSearch.current && searchRef.current) {
      focusSearch.current = false;
      searchRef.current.focus();
    }
  }, [section]);
  async function refresh() {
    await Promise.all([query.refetch(), sprintQuery.refetch()]);
  }
  async function perform(fn: () => Promise<unknown>): Promise<boolean> {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      await fn();
      await refresh();
      return true;
    } catch (e) {
      setError(errorMessage(e, "Could not save. Try again."));
      return false;
    } finally {
      setBusy(false);
      lock.current = false;
    }
  }
  const open = (n: number) => setOpened(String(n));
  const filtered = (rows: IssueCard[]) =>
    rows.filter(
      (i) =>
        (!deferred ||
          `${i.key} ${i.title} ${i.description ?? ""} ${i.externalRef ?? ""}`
            .toLowerCase()
            .includes(deferred)) &&
        (!area || i.area === area) &&
        (!priority || i.priority === priority) &&
        (!reporter || i.reporterId === reporter) &&
        (!status || i.status === status) &&
        (!waveParam || i.waveId === waveParam),
    );
  const backlog = filtered(
    (data?.issues ?? []).filter((i) => !i.sprintId && i.status !== "completed"),
  );
  // What this section holds before any search or filter.
  let everything: IssueCard[] = [];
  if (section === "backlog")
    everything = (data?.issues ?? []).filter(
      (i) => !i.sprintId && i.status !== "completed",
    );
  else if (section === "waves")
    everything = (data?.issues ?? []).filter((i) => i.waveId === wave?.id);
  else if (["current", "upcoming", "past"].includes(section))
    everything = (sprintQuery.data?.issues ?? [])
      .filter((i) => section === "past" || i.outcome !== "removed")
      .map((i) =>
        section === "past" && sprint?.closedAt
          ? { ...i, status: i.exitStatus ?? i.status }
          : i,
      );
  else everything = data?.issues ?? [];
  let rows = filtered(everything);
  if (section === "all")
    rows = rows.filter(
      (i) =>
        !sprintParam ||
        i.sprintId === sprintParam ||
        Boolean(
          data?.memberships.some(
            (m) => m.sprint_id === sprintParam && m.issue_id === i._id,
          ),
        ),
    );
  const proofCounts = testHelpCounts(rows);
  rows = rows.filter((i) => matchesTestHelp(i, proofFilter));
  const freshAll = useFreshRows(everything);
  const freshShown = useFreshRows(rows);
  const counts = Object.fromEntries(
    ISSUE_STATUSES.map((s) => [s, rows.filter((i) => i.status === s).length]),
  ) as Record<IssueStatus, number>;
  const waveIssues = (data?.issues ?? []).filter((i) => i.waveId === wave?.id);
  const waveProgress = progress(waveIssues);
  const waveSprintIds = new Set(
    data?.memberships
      .filter((m) => m.wave_id === wave?.id)
      .map((m) => m.sprint_id),
  );
  if (!canRead || !access)
    return <IssueAccessState loading={loading} error={accessError} />;
  if (section === "advanced")
    return (
      <div className="grid gap-3">
        <Button
          className="w-fit"
          variant="outline"
          onPress={() => setSection("current")}
        >
          Back to sprints
        </Button>
        <IssuesPage />
      </div>
    );
  return (
    <div className="issue-project-workspace grid min-w-0 gap-4 text-foreground">
      <IssuesHeader
        title="Issues"
        actions={
          <div className="flex gap-2">
            <Button
              variant="outline"
              isDisabled={busy}
              onPress={() => void perform(async () => {})}
            >
              Refresh
            </Button>
            {access.canWrite ? (
              <Button
                variant="primary"
                onPress={() => router.push("/issues/new")}
              >
                New issue{" "}
                <kbd className="hidden text-xs opacity-60 sm:inline">C</kbd>
              </Button>
            ) : null}
          </div>
        }
      />
      <nav
        aria-label="Issue projects"
        className="flex gap-1 overflow-x-auto border-b border-border pb-2"
      >
        {sections
          .filter((s) => s !== "advanced")
          .map((s) => (
            <Button
              key={s}
              variant={section === s ? "secondary" : "ghost"}
              className="shrink-0"
              aria-current={section === s ? "page" : undefined}
              onPress={() => {
                setSection(s);
                setError("");
              }}
            >
              {labels[s]}
            </Button>
          ))}
      </nav>
      {error || query.error || sprintQuery.error ? (
        <p
          role="alert"
          className="rounded-lg border border-danger/30 p-3 text-sm text-danger"
        >
          {error || query.error?.message || sprintQuery.error?.message} Use
          Refresh to try again.
        </p>
      ) : null}
      {!data ? (
        <p role="status" className="p-8 text-muted">
          Loading issues…
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="mr-auto text-lg font-semibold">{labels[section]}</h1>
            {["upcoming", "past", "review"].includes(section) &&
            choices.length ? (
              <select
                aria-label="Choose sprint"
                value={sprint?.id ?? ""}
                onChange={(e) => setSprint(e.target.value)}
              >
                {choices.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} · {formatDate(s.startDate)}
                  </option>
                ))}
              </select>
            ) : null}
            {section === "waves" ? (
              <>
                <select
                  aria-label="Choose wave"
                  value={wave?.id ?? ""}
                  onChange={(e) => setWave(e.target.value)}
                >
                  {data.waves.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
                {access.canTriage ? (
                  <>
                    <Button
                      variant="outline"
                      onPress={() => setEditingWave(wave ?? "new")}
                    >
                      Edit wave
                    </Button>
                    <Button
                      variant="outline"
                      onPress={() => setEditingWave("new")}
                    >
                      New wave
                    </Button>
                  </>
                ) : null}
              </>
            ) : null}
            {["current", "upcoming", "past"].includes(section) &&
            access.canTriage ? (
              <>
                <Button
                  variant="outline"
                  onPress={() => setEditingSprint("new")}
                >
                  New sprint
                </Button>
                {sprint ? (
                  <Button
                    variant="outline"
                    onPress={() => setEditingSprint(sprint)}
                  >
                    Edit sprint
                  </Button>
                ) : null}
              </>
            ) : null}
          </div>
          {editingSprint ? (
            <SprintEditor
              key={editingSprint === "new" ? "new" : editingSprint.id}
              sprint={editingSprint === "new" ? undefined : editingSprint}
              defaultStart={
                section === "upcoming" && current
                  ? new Date(Date.parse(current.endDate) + 86400000)
                      .toISOString()
                      .slice(0, 10)
                  : today
              }
              busy={busy}
              onCancel={() => setEditingSprint(null)}
              onSave={(b) => perform(() => saveSprint(b))}
            />
          ) : null}
          {editingWave ? (
            <WaveEditor
              key={editingWave === "new" ? "new" : editingWave.id}
              wave={editingWave === "new" ? undefined : editingWave}
              busy={busy}
              onCancel={() => setEditingWave(null)}
              onSave={(b) => perform(() => saveWave(b))}
            />
          ) : null}
          {["current", "upcoming", "past"].includes(section) ? (
            sprintQuery.data ? (
              <SprintSummary detail={sprintQuery.data} today={today} />
            ) : (
              <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted">
                {sprint
                  ? "Loading sprint…"
                  : section === "current"
                    ? "No sprint is running. Create a sprint, or plan the next one under Upcoming sprint."
                    : section === "upcoming"
                      ? "No upcoming sprint yet. Choose New sprint to plan one."
                      : "Finished sprints appear here, with their completed and rolled-over work."}
              </p>
            )
          ) : null}
          {section === "waves" && wave ? (
            <section
              aria-label="Wave progress"
              className="grid gap-3 rounded-2xl border border-border bg-surface p-5"
            >
              <h2 className="text-xl font-semibold">
                {wave.name} · {wave.goal}
              </h2>
              <p className="text-sm">
                {waveProgress.done} of {waveProgress.total} issues done ·{" "}
                {waveProgress.total
                  ? Math.round((waveProgress.done / waveProgress.total) * 100)
                  : 0}
                %
              </p>
              <progress
                className="h-2 w-full accent-current"
                max={waveProgress.total || 1}
                value={waveProgress.done}
              />
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <span className="text-muted">
                  Sprints that worked on this wave:
                </span>
                {data.sprints
                  .filter((s) => waveSprintIds.has(s.id))
                  .map((s) => (
                    <Button
                      key={s.id}
                      variant="outline"
                      size="sm"
                      onPress={() => {
                        setSprint(s.id);
                        setSection(
                          s.closedAt || s.endDate < today
                            ? "past"
                            : s.startDate > today
                              ? "upcoming"
                              : "current",
                        );
                      }}
                    >
                      {s.name}
                    </Button>
                  ))}
                {!waveSprintIds.size
                  ? "None yet — add an issue to a sprint."
                  : null}
              </div>
              <details>
                <summary className="cursor-pointer text-sm">
                  Features in Loren’s plan (
                  {data.features.filter((f) => f.waveId === wave.id).length})
                </summary>
                <p className="my-3 text-xs text-muted">
                  Planned features, not all finished. Newer meeting decisions
                  take priority; SAP connections and later coverage work do not
                  block route sales.
                </p>
                <ul className="grid gap-2 text-sm sm:grid-cols-2">
                  {data.features
                    .filter((f) => f.waveId === wave.id)
                    .map((f) => (
                      <li key={f.code}>
                        <span className="mr-2 font-mono text-xs text-muted">
                          {f.code}
                        </span>
                        {f.name}
                      </li>
                    ))}
                </ul>
                <p className="mt-3 text-xs text-muted">{wave.source}</p>
              </details>
            </section>
          ) : null}
          {section === "review" ? (
            sprintQuery.data ? (
              <SprintReviewPage
                detail={sprintQuery.data}
                access={access}
                onSaved={refresh}
                onOpen={open}
              />
            ) : (
              <p className="p-8 text-muted">
                {sprint
                  ? "Loading review…"
                  : "Create a sprint and add issues to start a review."}
              </p>
            )
          ) : (
            <>
              <div
                aria-label="Planning filters"
                className="flex flex-wrap gap-2"
              >
                <input
                  ref={searchRef}
                  className="min-w-48 flex-1"
                  type="search"
                  aria-label="Search issues"
                  placeholder="Search issues…  /"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
                <ReportFilters
                  active={[
                    section !== "waves" && waveParam
                      ? {
                          key: "wave",
                          label: `Wave: ${wave?.name ?? "Chosen"}`,
                          clear: () => setWave(null),
                        }
                      : null,
                    section === "all" && sprintParam
                      ? {
                          key: "sprint",
                          label: `Sprint: ${data.sprints.find((s) => s.id === sprintParam)?.name ?? "Chosen"}`,
                          clear: () => setSprint(null),
                        }
                      : null,
                    area
                      ? {
                          key: "area",
                          label: `Area: ${area}`,
                          clear: () => setArea(""),
                        }
                      : null,
                    priority
                      ? {
                          key: "priority",
                          label: `Priority: ${priority}`,
                          clear: () => setPriority(""),
                        }
                      : null,
                    reporter
                      ? {
                          key: "reporter",
                          label: `Reporter: ${data.issues.find((i) => i.reporterId === reporter)?.reporterName ?? "Chosen"}`,
                          clear: () => setReporter(""),
                        }
                      : null,
                    proofFilter
                      ? {
                          key: "proof",
                          label: "How to test: Chosen",
                          clear: () => setProofFilter(""),
                        }
                      : null,
                    status
                      ? {
                          key: "status",
                          label: `Status: ${ISSUE_STATUS_LABELS[status as IssueStatus]}`,
                          clear: () => setStatus(""),
                        }
                      : null,
                  ].filter((tag) => tag !== null)}
                  onClear={() => {
                    setSearch("");
                    setArea("");
                    setPriority("");
                    setReporter("");
                    setStatus("");
                    setProofFilter("");
                    setWave(null);
                    if (section === "all") setSprint(null);
                  }}
                >
                  {section !== "waves" ? (
                    <select
                      aria-label="Filter wave"
                      value={waveParam ?? ""}
                      onChange={(e) => setWave(e.target.value || null)}
                    >
                      <option value="">All waves</option>
                      {data.waves.map((w) => (
                        <option key={w.id} value={w.id}>
                          {w.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  {section === "all" ? (
                    <select
                      aria-label="Filter sprint"
                      value={sprintParam ?? ""}
                      onChange={(e) => setSprint(e.target.value || null)}
                    >
                      <option value="">All sprints</option>
                      {data.sprints.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  ) : null}
                  <select
                    aria-label="Filter area"
                    value={area}
                    onChange={(e) => setArea(e.target.value)}
                  >
                    <option value="">All areas</option>
                    {ISSUE_AREAS.map((a) => (
                      <option key={a}>{a}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter priority"
                    value={priority}
                    onChange={(e) => setPriority(e.target.value)}
                  >
                    <option value="">All priorities</option>
                    {ISSUE_PRIORITIES.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Filter reporter"
                    value={reporter}
                    onChange={(e) => setReporter(e.target.value)}
                  >
                    <option value="">All reporters</option>
                    {[
                      ...new Map(
                        data.issues
                          .filter((i) => i.reporterId)
                          .map((i) => [i.reporterId!, i.reporterName]),
                      ).entries(),
                    ]
                      .sort((a, b) => a[1].localeCompare(b[1]))
                      .map(([id, name]) => (
                        <option key={id} value={id}>
                          {name}
                        </option>
                      ))}
                  </select>
                  <TestHelpFilter
                    value={proofFilter}
                    counts={proofCounts}
                    onChange={setProofFilter}
                  />
                  <select
                    aria-label="Filter status"
                    value={status}
                    onChange={(e) => setStatus(e.target.value)}
                  >
                    <option value="">All statuses</option>
                    {ISSUE_STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {ISSUE_STATUS_LABELS[s]}
                      </option>
                    ))}
                  </select>
                </ReportFilters>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted">
                <p aria-live="polite">
                  {rows.length} issues
                  {section === "backlog"
                    ? " · Not in a sprint · Highest priority first"
                    : ""}
                </p>
                <div className="flex gap-1">
                  <TableDownloadButton
                    config={{
                      load: async (scope, signal) =>
                        scope === "all" ? freshAll(signal) : freshShown(signal),
                      filtered: rows.length !== everything.length,
                      scope: JSON.stringify([
                        section,
                        sprint?.id,
                        wave?.id,
                        rows.map((i) => i._id),
                      ]),
                    }}
                    columns={ISSUE_FILE_COLUMNS}
                    chosen={[]}
                    rowKey={(issue) => issue._id}
                    name="sunpride-issues"
                  />
                  {views.map((v) => (
                    <Button
                      key={v}
                      variant="ghost"
                      size="sm"
                      aria-pressed={view === v}
                      onPress={() => setView(v)}
                    >
                      {v === "list" ? "List" : "Board"}
                    </Button>
                  ))}
                </div>
              </div>
              {view === "board" ? (
                <IssuesBoard
                  issues={rows}
                  counts={counts}
                  canWrite={access.canTriage}
                  busy={busy}
                  onOpen={open}
                  onMove={(b) =>
                    perform(() => move({ ...b, relativePlacement: true })).then(
                      () => {},
                    )
                  }
                />
              ) : (
                <PlanningList
                  key={`${section}:${sprint?.id}:${wave?.id}:${deferred}:${area}:${priority}:${reporter}:${status}`}
                  issues={rows}
                  onOpen={open}
                />
              )}
              {section === "past" && sprintQuery.data ? (
                <div
                  aria-label="Sprint outcomes"
                  className="grid gap-2 rounded-xl border border-border p-4"
                >
                  <h2 className="font-medium">
                    What finished and what rolled over
                  </h2>
                  {sprintQuery.data.issues.map((i) => (
                    <p key={i._id} className="text-sm">
                      <button
                        className="underline"
                        onClick={() => open(i.number)}
                      >
                        {i.key}
                      </button>{" "}
                      ·{" "}
                      {i.outcome === "finished"
                        ? "Finished"
                        : i.outcome === "rolled_over"
                          ? `Rolled over to ${data.sprints.find((s) => s.id === i.destinationId)?.name ?? "backlog"}`
                          : i.outcome === "removed"
                            ? "Moved out during planning"
                            : "Still in sprint — finish the sprint below"}
                    </p>
                  ))}
                </div>
              ) : null}
              {section === "upcoming" && sprint && access.canTriage ? (
                <section
                  aria-label="Plan from backlog"
                  className="grid gap-3 rounded-xl border border-dashed border-border p-4"
                  onDragOver={(e) => {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "move";
                  }}
                  onDrop={(e) => {
                    e.preventDefault();
                    const id = e.dataTransfer.getData("text/plain");
                    if (data.issues.some((i) => i._id === id))
                      void perform(() =>
                        assign({ issueId: id, sprintId: sprint.id }),
                      );
                  }}
                >
                  <h2 className="font-medium">Add from backlog</h2>
                  <p className="text-sm text-muted">
                    Move an issue into {sprint.name}. Its status stays the same.
                  </p>
                  <PlanningList
                    issues={backlog}
                    onOpen={open}
                    busy={busy}
                    onAdd={(i) =>
                      void perform(() =>
                        assign({ issueId: i._id, sprintId: sprint.id }),
                      )
                    }
                  />
                </section>
              ) : null}
              {sprint &&
              !sprint.closedAt &&
              ["current", "past", "upcoming"].includes(section) &&
              access.canTriage ? (
                <section
                  className="flex flex-wrap items-center gap-3 rounded-xl border border-border p-4"
                  aria-label="Finish sprint"
                >
                  <div className="mr-auto">
                    <h2 className="text-sm font-medium">
                      Finish {sprint.name}
                    </h2>
                    <p className="text-xs text-muted">
                      Done work stays in its history. Move everything
                      unfinished:
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    isDisabled={busy}
                    onPress={() =>
                      void perform(() =>
                        closeSprint({
                          sprintId: sprint.id,
                          destination: "backlog",
                        }),
                      )
                    }
                  >
                    To backlog
                  </Button>
                  <Button
                    variant="outline"
                    isDisabled={busy}
                    onPress={() =>
                      void perform(() =>
                        closeSprint({
                          sprintId: sprint.id,
                          destination: "next",
                        }),
                      )
                    }
                  >
                    To next sprint
                  </Button>
                </section>
              ) : null}
            </>
          )}
          <Button
            className="w-fit"
            variant="ghost"
            size="sm"
            onPress={() => setSection("advanced")}
          >
            More filters and archived issues
          </Button>
        </>
      )}
      {opened ? (
        <IssuePanel
          key={opened}
          number={opened}
          onClose={() => setOpened(null)}
        >
          {data ? (
            <div className="mb-4 grid grid-cols-2 gap-3 rounded-xl border border-border p-3">
              <label className="grid gap-1 text-sm">
                Sprint
                <select
                  aria-label="Issue sprint"
                  disabled={busy || !access.canTriage}
                  value={
                    data.issues.find((i) => String(i.number) === opened)
                      ?.sprintId ?? ""
                  }
                  onChange={(e) => {
                    const i = data.issues.find(
                      (i) => String(i.number) === opened,
                    );
                    if (i)
                      void perform(() =>
                        assign({
                          issueId: i._id,
                          sprintId: e.target.value || null,
                        }),
                      );
                  }}
                >
                  <option value="">No sprint</option>
                  {data.sprints
                    .filter((s) => !s.closedAt)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name}
                      </option>
                    ))}
                </select>
              </label>
              <label className="grid gap-1 text-sm">
                Wave
                <select
                  aria-label="Issue wave"
                  disabled={busy || !access.canTriage}
                  value={
                    data.issues.find((i) => String(i.number) === opened)
                      ?.waveId ?? ""
                  }
                  onChange={(e) => {
                    const i = data.issues.find(
                      (i) => String(i.number) === opened,
                    );
                    if (i)
                      void perform(() =>
                        assign({
                          issueId: i._id,
                          waveId: e.target.value || null,
                        }),
                      );
                  }}
                >
                  <option value="">No wave</option>
                  {data.waves.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          ) : null}
        </IssuePanel>
      ) : null}
    </div>
  );
}

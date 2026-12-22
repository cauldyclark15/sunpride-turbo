"use client";
import { useState } from "react";
import { Button } from "@heroui/react";
import type { Sprint, SprintDetail, Wave } from "./planning-model";
import { daysLeft, progress } from "./planning-model";
import { formatDate, manilaDay } from "../../lib/format";
import { MAX_TEXT_LENGTH } from "../../lib/issues";

export function SprintSummary({
  detail,
  today,
}: {
  detail: SprintDetail;
  today: string;
}) {
  const counted = detail.issues
    .filter((i) => i.outcome !== "removed")
    .map((i) => ({
      status: detail.sprint.closedAt ? (i.exitStatus ?? i.status) : i.status,
    }));
  const p = progress(counted);
  const pieces = [
    ["Done", p.done, "bg-success"],
    ["Testing", p.testing, "bg-accent"],
    ["In progress", p.inProgress, "bg-warning"],
    ["Not started", p.notStarted, "bg-default"],
  ] as const;
  const max = Math.max(1, ...detail.burnup.map((d) => d.total));
  const points = (key: "total" | "done") =>
    detail.burnup
      .map(
        (d, i) =>
          `${12 + (i * 576) / Math.max(1, detail.burnup.length - 1)},${110 - (d[key] * 92) / max}`,
      )
      .join(" ");
  return (
    <section
      aria-label="Sprint progress"
      className="grid gap-5 rounded-2xl border border-border bg-surface p-5 lg:grid-cols-[1.2fr_1fr]"
    >
      <div className="grid content-start gap-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">{detail.sprint.name}</h2>
            <p className="mt-1 text-sm text-muted">
              {formatDate(detail.sprint.startDate)} –{" "}
              {formatDate(detail.sprint.endDate)}
            </p>
          </div>
          <span className="shrink-0 rounded-lg bg-surface-secondary px-3 py-2 text-sm">
            {detail.sprint.closedAt
              ? "Finished"
              : `${daysLeft(detail.sprint, today)} days left`}
          </span>
        </div>
        <p className="text-sm">
          {detail.sprint.goal || "Add a goal when you plan this sprint."}
        </p>
        {detail.sprint.description ? (
          <div className="grid gap-1">
            <h3 className="text-sm font-medium">Sprint scope</h3>
            <p className="whitespace-pre-wrap break-words text-sm">
              {detail.sprint.description}
            </p>
          </div>
        ) : null}
        <p className="text-sm">
          <strong className="text-2xl tabular-nums">
            {p.done}
            <span className="text-base font-normal text-muted">
              {" "}
              / {p.total}
            </span>
          </strong>{" "}
          done · {p.total ? Math.round((p.done / p.total) * 100) : 0}%
        </p>
        <div
          className="flex h-3 overflow-hidden rounded-full bg-surface-secondary"
          aria-label="Sprint completion"
          role="progressbar"
          aria-valuenow={p.done}
          aria-valuemin={0}
          aria-valuemax={p.total || 1}
        >
          {pieces.map(([name, n, color]) => (
            <span
              key={name}
              title={`${name}: ${n}`}
              className={color}
              style={{ width: `${p.total ? (n / p.total) * 100 : 0}%` }}
            />
          ))}
        </div>
        <div className="flex flex-wrap gap-x-4 gap-y-2 text-xs text-muted">
          {pieces.map(([name, n, color]) => (
            <span className="flex items-center gap-1.5" key={name}>
              <span className={`size-2 rounded-full ${color}`} />
              {name} {n}
            </span>
          ))}
        </div>
      </div>
      <div className="grid content-start gap-2">
        <h3 className="text-sm font-medium">Work finished over time</h3>
        <svg
          viewBox="0 0 600 130"
          role="img"
          aria-label="Sprint burn-up: total issues and done issues"
          className="h-36 w-full overflow-visible"
        >
          <path
            d="M12 12V110H588"
            fill="none"
            stroke="currentColor"
            opacity=".15"
          />
          {detail.burnup.length > 0 ? (
            <>
              <polyline
                points={points("total")}
                stroke="currentColor"
                opacity=".25"
                fill="none"
                strokeWidth="2"
              />
              <polyline
                points={points("done")}
                stroke="currentColor"
                fill="none"
                strokeWidth="3"
              />
              {detail.burnup.map((d, i) => (
                <circle
                  key={d.date}
                  cx={12 + (i * 576) / Math.max(1, detail.burnup.length - 1)}
                  cy={110 - (d.done * 92) / max}
                  r="3"
                  fill="currentColor"
                >
                  <title>{`${d.date}: ${d.done} done of ${d.total}`}</title>
                </circle>
              ))}
            </>
          ) : null}
        </svg>
        <div className="flex justify-between text-xs text-muted">
          <span>{formatDate(detail.sprint.startDate)}</span>
          <span>Dark: done · Light: total</span>
          <span>
            {formatDate(detail.burnup.at(-1)?.date ?? detail.sprint.endDate)}
          </span>
        </div>
        <p className="text-xs text-muted">
          {detail.recordedFrom
            ? `History recorded from ${formatDate(detail.recordedFrom.slice(0, 10))}.`
            : "History appears when issues are added."}
        </p>
      </div>
    </section>
  );
}
export function SprintEditor({
  sprint,
  onSave,
  onCancel,
  busy,
  defaultStart,
}: {
  sprint?: Sprint;
  defaultStart?: string;
  onSave: (b: Record<string, unknown>) => Promise<boolean>;
  onCancel: () => void;
  busy: boolean;
}) {
  const [name, setName] = useState(sprint?.name ?? "");
  const [start, setStart] = useState(
    () => sprint?.startDate ?? defaultStart ?? manilaDay(Date.now())!,
  );
  const endFor = (value: string) =>
    value && Number.isFinite(Date.parse(value))
      ? new Date(Date.parse(value) + 20 * 86400000).toISOString().slice(0, 10)
      : "";
  const [end, setEnd] = useState(sprint?.endDate ?? endFor(start));
  const [goal, setGoal] = useState(sprint?.goal ?? "");
  const [description, setDescription] = useState(sprint?.description ?? "");
  return (
    <form
      aria-label="Sprint details"
      className="grid gap-3 rounded-xl border border-border bg-surface p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({
          sprintId: sprint?.id,
          name: name || undefined,
          startDate: start || undefined,
          endDate: end || undefined,
          goal,
          description,
        }).then((saved) => {
          if (saved) onCancel();
        });
      }}
    >
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1 text-sm">
          Sprint name
          <input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Name this sprint"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Goal
          <input
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
            placeholder="What should be finished?"
          />
        </label>
        <label className="grid gap-1 text-sm">
          Start date
          <input
            type="date"
            value={start}
            onChange={(e) => {
              const v = e.target.value;
              setStart(v);
              if (!sprint) setEnd(endFor(v));
            }}
          />
        </label>
        <label className="grid gap-1 text-sm">
          End date
          <input
            type="date"
            value={end}
            onChange={(e) => setEnd(e.target.value)}
          />
        </label>
        <label className="grid gap-1 text-sm sm:col-span-2">
          Sprint scope
          <textarea
            rows={4}
            maxLength={MAX_TEXT_LENGTH}
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            placeholder="Describe what belongs in this sprint and what comes later."
          />
        </label>
      </fieldset>
      <p className="text-xs text-muted">
        Three weeks to start. Change the dates whenever you need.
      </p>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" isPending={busy}>
          Save sprint
        </Button>
        <Button variant="outline" onPress={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
export function WaveEditor({
  wave,
  onSave,
  onCancel,
  busy,
}: {
  wave?: Wave;
  onSave: (b: Record<string, unknown>) => Promise<boolean>;
  onCancel: () => void;
  busy: boolean;
}) {
  const [name, setName] = useState(wave?.name ?? "");
  const [goal, setGoal] = useState(wave?.goal ?? "");
  return (
    <form
      aria-label="Wave details"
      className="grid gap-3 rounded-xl border border-border p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void onSave({ waveId: wave?.id, name: name || undefined, goal }).then(
          (saved) => {
            if (saved) onCancel();
          },
        );
      }}
    >
      <label className="grid gap-1 text-sm">
        Wave name
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label className="grid gap-1 text-sm">
        Goal
        <input value={goal} onChange={(e) => setGoal(e.target.value)} />
      </label>
      <div className="flex gap-2">
        <Button type="submit" variant="primary" isPending={busy}>
          Save wave
        </Button>
        <Button variant="outline" onPress={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

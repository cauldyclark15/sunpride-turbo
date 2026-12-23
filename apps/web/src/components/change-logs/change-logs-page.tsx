"use client";

import { EmptyPanel, UnderlineTabs } from "@sunpride/ui";
import { useApi } from "../../lib/api";
import { formatDate } from "../../lib/format";
import { useUrlTab } from "../../lib/use-url-tab";
import { TONE_DOT } from "../cockpit/kit/tone";

/**
 * SP-0273: Change Logs. Every update to the website and the Field app, newest first, in the
 * style of GitHub Releases: a date and product on the left, the update and its New / Improved /
 * Fixed lists on the right. Release automation publishes entries through POST /api/v1/change-logs.
 */

export type ChangeLogProduct = "website" | "field_app";
export type ChangeLogKind = "new" | "improved" | "fixed";
export type ChangeLogEntry = {
  id: string;
  product: ChangeLogProduct;
  version: string | null;
  title: string;
  summary: string | null;
  items: { kind: ChangeLogKind; text: string }[];
  published_at: string;
};

export const PRODUCT_LABEL: Record<ChangeLogProduct, string> = {
  website: "Website",
  field_app: "Field app",
};

const FILTERS = ["all", "website", "field_app"] as const;
type Filter = (typeof FILTERS)[number];
const FILTER_ITEMS = [
  ["all", "All"],
  ["website", "Website"],
  ["field_app", "Field app"],
] as const satisfies readonly (readonly [Filter, string])[];

const SECTIONS = [
  { kind: "new", label: "New", dot: TONE_DOT.ok },
  { kind: "improved", label: "Improved", dot: TONE_DOT.info },
  { kind: "fixed", label: "Fixed", dot: TONE_DOT.watch },
] as const satisfies readonly {
  kind: ChangeLogKind;
  label: string;
  dot: string;
}[];

/** The ids of the newest entry of each product (those get the Latest chip). */
export function latestIds(entries: readonly ChangeLogEntry[]): Set<string> {
  const newest = new Map<string, ChangeLogEntry>();
  for (const entry of entries) {
    const seen = newest.get(entry.product);
    if (!seen || Date.parse(entry.published_at) > Date.parse(seen.published_at))
      newest.set(entry.product, entry);
  }
  return new Set([...newest.values()].map((entry) => entry.id));
}

/** Newest first, whatever order the server sent. */
export function newestFirst(entries: readonly ChangeLogEntry[]) {
  return [...entries].sort(
    (a, b) => Date.parse(b.published_at) - Date.parse(a.published_at),
  );
}

const chip =
  "inline-flex w-fit items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-medium";

const updateCopy = (text: string) =>
  text.replace(/\bapp version\b/gi, "app update");

function EntryCard({
  entry,
  latest,
}: {
  entry: ChangeLogEntry;
  latest: boolean;
}) {
  const sections = SECTIONS.map((section) => ({
    ...section,
    items: entry.items.filter((item) => item.kind === section.kind),
  })).filter((section) => section.items.length);
  return (
    <article
      aria-labelledby={`change-log-${entry.id}`}
      data-testid="change-log-entry"
      className="grid gap-3 rounded-2xl border border-border bg-surface p-5 md:grid-cols-[168px_minmax(0,1fr)] md:gap-8"
    >
      <div className="flex flex-wrap items-center gap-2 md:flex-col md:items-start md:gap-3">
        <time
          dateTime={entry.published_at}
          className="text-sm font-medium text-foreground"
        >
          {formatDate(entry.published_at)}
        </time>
        <span className={`${chip} bg-default-soft text-foreground`}>
          {PRODUCT_LABEL[entry.product]}
        </span>
      </div>
      <div className="grid min-w-0 gap-3">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h2
            id={`change-log-${entry.id}`}
            className="text-[19px] font-semibold tracking-tight text-foreground"
          >
            {updateCopy(entry.title)}
          </h2>
          {latest ? (
            <span className={`${chip} bg-accent text-accent-foreground`}>
              Latest
            </span>
          ) : null}
        </div>
        {entry.summary ? (
          <p className="text-sm text-muted">{updateCopy(entry.summary)}</p>
        ) : null}
        {sections.map((section) => (
          <section key={section.kind} className="grid gap-1.5">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
              <span
                aria-hidden
                className={`inline-block size-2 rounded-full ${section.dot}`}
              />
              {section.label}
            </h3>
            <ul className="grid list-disc gap-1 pl-6 text-sm text-foreground marker:text-muted">
              {section.items.map((item, index) => (
                <li key={`${section.kind}-${index}`}>
                  {updateCopy(item.text)}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </article>
  );
}

export function ChangeLogsView({
  entries,
  filter,
}: {
  entries: readonly ChangeLogEntry[];
  filter: Filter;
}) {
  const latest = latestIds(entries);
  const shown = newestFirst(entries).filter(
    (entry) => filter === "all" || entry.product === filter,
  );
  if (!shown.length)
    return (
      <EmptyPanel
        title="No updates yet"
        description={
          filter === "all"
            ? "Updates will appear here as they are released."
            : `No ${PRODUCT_LABEL[filter]} updates have been published yet.`
        }
      />
    );
  return (
    <div className="grid gap-4">
      {shown.map((entry) => (
        <EntryCard key={entry.id} entry={entry} latest={latest.has(entry.id)} />
      ))}
    </div>
  );
}

export function ChangeLogsPage() {
  const [filter, setFilter] = useUrlTab(FILTERS, "all", "product");
  const result = useApi<{ entries: ChangeLogEntry[] }>(
    ["change-logs"],
    "/api/v1/change-logs",
  );
  return (
    <div className="grid max-w-4xl gap-6">
      <header className="grid gap-1">
        <h1 className="text-[26px] font-semibold tracking-tight text-foreground">
          Change Logs
        </h1>
        <p className="text-sm text-muted">All website and Field app updates.</p>
      </header>
      <UnderlineTabs
        label="Filter updates"
        items={FILTER_ITEMS}
        activeId={filter}
        onChange={setFilter}
      />
      {result.error ? (
        <div role="alert" className="grid justify-items-start gap-2 text-sm">
          <p className="text-danger">
            {result.error.userMessage ||
              "Updates unavailable. Check your connection, then Try again."}
          </p>
          <button
            type="button"
            onClick={() => void result.refetch()}
            className="inline-flex h-9 items-center rounded-lg border border-border px-3 font-medium text-foreground hover:bg-default-soft"
          >
            Try again
          </button>
        </div>
      ) : !result.data ? (
        <p role="status" className="text-sm text-muted">
          Loading…
        </p>
      ) : (
        <ChangeLogsView entries={result.data.entries} filter={filter} />
      )}
    </div>
  );
}

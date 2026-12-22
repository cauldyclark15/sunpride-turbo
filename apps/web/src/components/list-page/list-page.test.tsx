import { renderToStaticMarkup } from "react-dom/server";
import Link from "next/link";
import { describe, expect, it, vi } from "vitest";
import { splitCsv } from "../../lib/csv";

const exportState = vi.hoisted(() => ({
  selected: null as string[] | null,
  run: undefined as undefined | (() => void),
  download: vi.fn(),
}));
vi.mock("../../lib/import-csv-export", async (original) => ({
  ...(await original<typeof import("../../lib/import-csv-export")>()),
  downloadCsv: (...args: unknown[]) => exportState.download(...args),
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) => {
      if (
        exportState.selected &&
        initial &&
        typeof initial === "object" &&
        "keys" in initial
      )
        return [{ ...initial, keys: new Set(exportState.selected) }, vi.fn()];
      return actual.useState(initial);
    },
  };
});
vi.mock("react/jsx-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-runtime")>();
  const wrap =
    (fn: typeof actual.jsx) =>
    (type: React.ElementType, props: Record<string, unknown>, key: string) => {
      if (type === "button" && props.children === "Export selected")
        exportState.run = props.onClick as () => void;
      return fn(type, props, key);
    };
  return { ...actual, jsx: wrap(actual.jsx), jsxs: wrap(actual.jsxs) };
});
vi.mock("react/jsx-dev-runtime", async (original) => {
  const actual = await original<typeof import("react/jsx-dev-runtime")>();
  return {
    ...actual,
    jsxDEV: (...args: Parameters<typeof actual.jsxDEV>) => {
      const props = args[1] as Record<string, unknown>;
      if (args[0] === "button" && props.children === "Export selected")
        exportState.run = props.onClick as () => void;
      return actual.jsxDEV(...args);
    },
  };
});

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

import {
  countLine,
  isActionColumn,
  ListPage,
  toCsv,
  type ListColumn,
} from "./list-page";

type Thing = { id: string; name: string; note: string };
const columns: ListColumn<Thing>[] = [
  {
    key: "name",
    label: "Name",
    primary: true,
    render: (r) => r.name,
    text: (r) => r.name,
  },
  { key: "note", label: "Note", render: (r) => r.note, text: (r) => r.note },
];
const base = {
  noun: { one: "thing", many: "things" },
  page: 1,
  onPage: () => {},
  q: "",
  onSearch: () => {},
  searchPlaceholder: "Search things",
  columns,
  rowKey: (r: Thing) => r.id,
};
const html = (el: React.ReactElement) =>
  renderToStaticMarkup(el).replaceAll("&amp;", "&");

describe("ListPage", () => {
  it("SP-0386 gives an empty approval queue its own next action", () => {
    const out = html(
      <ListPage
        {...base}
        rows={[]}
        total={0}
        empty={{
          title: "All reviewed",
          detail: "New requests appear here.",
          action: <Link href="/customers">View customers</Link>,
        }}
      />,
    );
    expect(out).toContain("All reviewed");
    expect(out).toContain("New requests appear here.");
    expect(out).toContain('href="/customers"');
    expect(out).not.toContain("No things yet");
  });
  it.each([
    { q: "Alpha" },
    { filter: "open" },
    { filterPanel: { node: <span>Branch</span>, active: 1 } },
    { page: 2, total: 80 },
    { range: { from: 26, to: 25, more: true } },
  ])(
    "SP-0386 keeps filtered and later pages distinct from an empty queue: %j",
    (props) => {
      const out = html(
        <ListPage
          {...base}
          rows={[]}
          total={0}
          {...props}
          empty={{ title: "All reviewed", detail: "New requests appear here." }}
        />,
      );
      expect(out).not.toContain("All reviewed");
      expect(out).not.toContain("New requests appear here.");
    },
  );

  it("keeps selection, filters, paging and complete CSV columns with compact rows", () => {
    const rows = [{ id: "a", name: "Alpha", note: "Evidence" }];
    const out = html(
      <ListPage
        {...base}
        rows={rows}
        total={120}
        compactRow={(r) => <span>{r.name}</span>}
        onAdd={() => {}}
        filters={[{ id: "open", label: "Open", count: 4 }]}
      />,
    );
    expect(out).toContain("Select all things on this page");
    expect(out).toContain("Select Alpha");
    expect(out).toContain("Search things");
    expect(out).toContain("Add thing");
    expect(out).toContain("Showing 1–50 of 120 things");
    expect(out).toContain('data-testid="list-pages"');
    expect(out).not.toContain('data-testid="list-table"');
    expect(toCsv(columns, rows)).toBe(
      '\uFEFFsep=,\r\n"Name","Note"\r\n"Alpha","Evidence"\r\n',
    );
  });
  it("keeps the main row action outside folded compact details", () => {
    const out = html(
      <ListPage
        {...base}
        rows={[{ id: "a", name: "Alpha", note: "x" }]}
        total={1}
        compactRow={(r) => (
          <details>
            <summary>{r.name}</summary>
            <p>Details only</p>
          </details>
        )}
        rowEnd={() => <button>Edit Alpha</button>}
      />,
    );
    expect(out).toMatch(
      /<\/details><div[^>]*data-testid="compact-row-action"><button>Edit Alpha<\/button>/,
    );
    expect(out).toContain('aria-label="Select Alpha"');
  });
  it("explains empty filtered pages without claiming the whole list is empty", () => {
    const out = html(
      <ListPage
        {...base}
        rows={[]}
        total={null}
        range={{ from: 26, to: 25, more: true }}
        filter="open"
        onFilter={() => {}}
      />,
    );
    expect(out).toContain("No things match these filters");
    expect(out).toContain("Try the next page");
    expect(out).toContain("Clear all");
    expect(out).not.toContain("No things yet");
  });
  it("renders search, Add, filter chips, rows with checkboxes and pages", () => {
    const out = html(
      <ListPage
        {...base}
        rows={[{ id: "a", name: "Alpha", note: "x" }]}
        total={120}
        onAdd={() => {}}
        filters={[{ id: "open", label: "Open", count: 4 }]}
        filter="open"
        rowHref={(r) => `/t/${r.id}`}
      />,
    );
    expect(out).toContain("Search things");
    expect(out).toContain("Add thing");
    expect(out).toContain('value="open" selected=""');
    expect(out).toContain('aria-label="Remove Open"');
    expect(out).toContain('href="/t/a"');
    expect(out).toContain('type="checkbox"');
    expect(out).toContain("Showing 1–50 of 120 things");
    expect(out).toContain('data-testid="list-pages"');
  });
  it("keeps wide lists readable and scrollable, including the last row action", () => {
    const out = html(
      <ListPage
        {...base}
        rows={[{ id: "a", name: "Alpha", note: "x" }]}
        total={1}
        rowEnd={() => <button>Edit Alpha</button>}
      />,
    );
    expect(out).toMatch(
      /class="[^"]*overflow-x-auto[^"]*"[^>]*data-testid="list-table"/,
    );
    expect(out).toContain("minmax(12rem,2fr)");
    expect(out).toContain("minmax(9rem,1fr)");
    expect(out).toContain("minmax(max-content,1fr)");
    expect(out).toContain("Edit Alpha");
    // Minimum table tracks apply only from sm up; phones retain stacked cards.
    // Header and rows share one grid, so the table is as wide as its columns.
    expect(out).toMatch(
      /class="sm:grid sm:w-fit sm:min-w-full[^"]*"[^>]*data-testid="list-grid"|data-testid="list-grid"[^>]*class="sm:grid sm:w-fit sm:min-w-full/,
    );
    expect(out).toContain(
      "sm:col-span-full sm:[grid-template-columns:subgrid]",
    );
  });
  it("never clips row buttons: button columns size to their buttons", () => {
    const out = html(
      <ListPage
        {...base}
        columns={[
          ...columns,
          {
            key: "actions",
            label: "",
            align: "right",
            render: (r: { name: string }) => (
              <span>
                <button>Reset password {r.name}</button>
                <button>Sign out all phones {r.name}</button>
              </span>
            ),
          },
        ]}
        rows={[{ id: "a", name: "Alpha", note: "x" }]}
        total={1}
      />,
    );
    // The empty-label button column takes an auto track, not a squeezable one.
    expect(out).toMatch(
      /grid-template-columns:2\.5rem minmax\(12rem,2fr\)[^;"]* auto/,
    );
    // Its cell does not truncate (which would hide the last buttons).
    const cell = out.match(
      /<span class="([^"]*)"><span[^>]*><\/span><span><button>Reset password Alpha/,
    );
    expect(cell?.[1]).toBeDefined();
    expect(cell?.[1]).not.toContain("truncate");
    expect(out).toContain("Sign out all phones Alpha");
  });
  it("lets a column choose its own track width", () => {
    const out = html(
      <ListPage
        {...base}
        columns={[
          ...columns,
          {
            key: "go",
            label: "",
            width: "minmax(18rem,auto)",
            render: () => "Go",
          },
        ]}
        rows={[{ id: "a", name: "Alpha", note: "x" }]}
        total={1}
      />,
    );
    expect(out).toContain("minmax(9rem,1fr) minmax(18rem,auto)");
  });
  it("treats explicit action columns and empty labels as button columns", () => {
    expect(isActionColumn({ key: "x", label: "", render: () => null })).toBe(
      true,
    );
    expect(
      isActionColumn({
        key: "x",
        label: "Do",
        actions: true,
        render: () => null,
      }),
    ).toBe(true);
    expect(
      isActionColumn({ key: "x", label: "Name", render: () => null }),
    ).toBe(false);
  });
  it("empty search offers to add the typed name", () => {
    const out = html(
      <ListPage {...base} rows={[]} total={0} q="Zeta" onAdd={() => {}} />,
    );
    expect(out).toContain("No thing named “Zeta”");
    expect(out).toContain("Add “Zeta” as a new thing");
    expect(out).toContain("Clear search");
  });
  it("no Add without onAdd", () => {
    const out = html(<ListPage {...base} rows={[]} total={0} q="" />);
    expect(out).toContain("No things yet");
    expect(out).not.toContain("Add thing");
  });
  it("SP-0402 offers Export all without selecting rows, independently of the page", () => {
    const run = vi.fn().mockResolvedValue(undefined);
    const out = html(
      <ListPage {...base} rows={[]} total={null} page={2} onExportAll={run} />,
    );
    expect(out).toContain("Export all");
    expect(out).toContain("every page in this list");
    expect(out).not.toContain("Export selected");
  });
  it("exports chosen rows as CSV", () => {
    expect(
      toCsv(columns, [
        { id: "a", name: "Alpha", note: 'says "hi", ok' },
        { id: "b", name: "Beta", note: "" },
      ]),
    ).toBe(
      '\uFEFFsep=,\r\n"Name","Note"\r\n"Alpha","says ""hi"", ok"\r\n"Beta",""\r\n',
    );
  });
  it("SP-0398 exports only picked rows with separate report fields, not grouped display cells", () => {
    exportState.selected = ["a"];
    exportState.download.mockClear();
    try {
      html(
        <ListPage
          {...base}
          rows={[
            { id: "a", name: "Ana", note: "0007" },
            { id: "b", name: "Ben", note: "0008" },
          ]}
          total={2}
          exportName="people"
          exportColumns={[
            { label: "Name", text: (row) => row.name },
            { label: "Employee ID", text: (row) => row.note },
          ]}
        />,
      );
      expect(exportState.run).toBeTypeOf("function");
      exportState.run!();
      expect(exportState.download).toHaveBeenCalledOnce();
      const [filename, csv] = exportState.download.mock.calls[0]!;
      expect(filename).toBe("people.csv");
      expect(splitCsv(csv.slice(csv.indexOf("\r\n") + 2))).toEqual([
        ["Name", "Employee ID"],
        ["Ana", "0007"],
      ]);
    } finally {
      exportState.selected = null;
      exportState.run = undefined;
    }
  });
});

describe("ListPage conventions (WEB-177)", () => {
  const one = [{ id: "a", name: "Alpha", note: "x" }];
  it("a single page still shows the Pages bar with Prev and Next disabled (L6)", () => {
    const out = html(<ListPage {...base} rows={one} total={1} />);
    expect(out).toContain('data-testid="list-pages"');
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Prev<\/button>/);
    expect(out).toMatch(/<button[^>]*disabled=""[^>]*>Next<\/button>/);
  });
  it("cursor lists without a total still get the count line (L1)", () => {
    const noun = { one: "product", many: "products" };
    expect(countLine(noun, null, 1, 25, { from: 26, to: 50, more: true })).toBe(
      "Showing 26–50 products · more on the next page",
    );
    expect(countLine(noun, null, 1, 25, { from: 1, to: 12, more: false })).toBe(
      "Showing 1–12 of 12 products",
    );
    expect(countLine(noun, 312, 2, 50)).toBe("Showing 51–100 of 312 products");
    const out = html(
      <ListPage
        {...base}
        rows={one}
        total={null}
        range={{ from: 1, to: 1, more: false }}
      />,
    );
    expect(out).toContain("Showing 1–1 of 1 thing");
  });
  it("folds extra filter dropdowns behind a Filters toggle on a phone", () => {
    const out = html(
      <ListPage
        {...base}
        rows={one}
        total={1}
        filterPanel={{ node: <select aria-label="Region" />, active: 2 }}
      />,
    );
    expect(out).toMatch(/aria-expanded="false"[^>]*>Filters/);
    // Fold optional filters at laptop and phone widths until requested.
    expect(out).toContain('class="hidden"');
    expect(out).not.toContain('class="hidden sm:block"');
    // the search box comes before the filter panel
    expect(out.indexOf('data-testid="list-search"')).toBeLessThan(
      out.indexOf('data-testid="list-filter-panel"'),
    );
  });
});

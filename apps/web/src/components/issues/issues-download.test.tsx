import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { IssuesPage } from "./issues-page";

type Load = (
  signal: AbortSignal,
  scope: "all" | "filtered",
) => Promise<unknown[]>;
const state = vi.hoisted(() => ({
  load: null as Load | null,
  queries: [] as unknown[],
  fetched: [] as unknown[],
}));

const every = Array.from({ length: 510 }, (_, n) => ({ _id: `i${n}` }));
vi.mock("./issues-list", () => ({
  IssuesList: (props: { load: Load }) => {
    state.load = props.load;
    return null;
  },
}));
vi.mock("./issue-access", () => ({
  useIssueAccess: () => ({ access: {}, canRead: true, loading: false }),
  IssuesHeader: () => null,
  IssueAccessState: () => null,
}));
vi.mock("./data", () => ({
  useIssueCommand: () => async () => {},
  useIssueQuery: (action: string, params: unknown) => {
    if (action === "board") state.queries.push(params);
    return {
      data:
        action === "board"
          ? { issues: every.slice(0, 500), counts: {}, total: 510 }
          : [],
    };
  },
}));
vi.mock("../../lib/use-url-tab", () => ({
  useUrlTab: () => ["list", () => {}],
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({}) }));
vi.mock("../../lib/api", () => ({
  useLive: () => {},
  apiFetch: async (path: string, options: { query: unknown }) => {
    state.fetched.push({ path, query: options.query });
    return { issues: every };
  },
}));

describe("downloading the issue list", () => {
  it("asks for every issue, past the board's first 500", async () => {
    renderToStaticMarkup(<IssuesPage />);
    expect(state.queries.at(-1)).toMatchObject({ every: "true" });
    const signal = new AbortController().signal;
    expect(await state.load!(signal, "all")).toHaveLength(510);
    expect(await state.load!(signal, "filtered")).toHaveLength(510);
    expect(state.fetched).toEqual([
      {
        path: "/api/v1/issues/board",
        query: { archived: false, every: "true" },
      },
      {
        path: "/api/v1/issues/board",
        query: expect.objectContaining({ archived: false, every: "true" }),
      },
    ]);
  });
});

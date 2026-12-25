import { reportCsv } from "../../lib/report-csv";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import {
  progress,
  daysLeft,
  reviewColumns,
  issueShortcut,
  type Planning,
  type SprintDetail,
} from "./planning-model";
import { SprintSummary, SprintEditor } from "./sprint-summary";
import { SprintReviewPage } from "./sprint-review";
import { ProjectIssuesPage, PlanningList } from "./projects-page";

const state = vi.hoisted(() => ({
  reviewChoice: null as "pass" | "fail" | null,
  section: "current",
  params: "",
  planning: undefined as Planning | undefined,
  detail: undefined as SprintDetail | undefined,
}));
vi.mock("react", async (original) => {
  const actual = await original<typeof import("react")>();
  return {
    ...actual,
    useState: (initial: unknown) =>
      actual.useState(
        initial === null && state.reviewChoice ? state.reviewChoice : initial,
      ),
  };
});
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () =>
    new URLSearchParams(`section=${state.section}&${state.params}`),
  usePathname: () => "/issues",
}));
vi.mock("../../lib/api", () => ({
  useLive: vi.fn(),
  apiFetch: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock("./data", () => ({
  useIssueCommand: () => vi.fn(),
  useIssueQuery: (name: string) => ({
    data:
      name === "planning"
        ? state.planning
        : name === "sprint"
          ? state.detail
          : undefined,
    error: null,
    refetch: vi.fn(),
  }),
}));
vi.mock("./issue-access", () => ({
  useIssueAccess: () => ({
    canRead: true,
    access: {
      canRead: true,
      canWrite: true,
      canTriage: true,
      canManage: true,
      maxVideoBytes: 75000000,
    },
  }),
  IssueAccessState: () => null,
  IssuesHeader: ({
    title,
    actions,
  }: {
    title: string;
    actions: React.ReactNode;
  }) => (
    <header>
      {title}
      {actions}
    </header>
  ),
}));
vi.mock("./issue-detail-page", () => ({ IssueDetailPage: () => null }));
vi.mock("./issues-page", () => ({ IssuesPage: () => null }));
vi.mock("@heroui/react", () => ({
  Button: ({
    children,
    onPress,
    isDisabled,
    isPending,
    variant,
    ...props
  }: {
    children: React.ReactNode;
    onPress?: () => void;
    isDisabled?: boolean;
    isPending?: boolean;
    variant?: string;
  }) => {
    void variant;
    return (
      <button {...props} disabled={isDisabled || isPending} onClick={onPress}>
        {children}
      </button>
    );
  },
}));
vi.mock("@sunpride/ui", () => ({
  StatusPill: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
  WorkspaceIcon: () => null,
}));
const s = {
  id: "s1",
  name: "Sprint 1",
  goal: "Close route sales",
  description:
    "Selling and collections in Sprint 1.\nRemittance and audit in Sprint 2.",
  startDate: "2026-12-21",
  endDate: "2027-01-10",
  closedAt: null,
};
const card = {
  _id: "i1",
  number: 373,
  key: "SP-0373",
  title: "Stock request",
  priority: "high" as const,
  area: "Inventory",
  status: "for_retest" as const,
  order: 1024,
  reporterName: "Loren",
  reporterId: "reporter1",
  commentCount: 0,
  attachmentCount: 0,
  createdAt: 0,
  updatedAt: 0,
  sprintId: "s1",
  waveId: "w1",
};
const detail: SprintDetail = {
  sprint: s,
  issues: [
    {
      ...card,
      outcome: "active",
      exitStatus: null,
      destinationId: null,
      reviews: [],
    },
  ],
  burnup: [{ date: "2026-12-21", total: 1, done: 0 }],
  recordedFrom: "2026-12-21T03:00:00Z",
};
const planning: Planning = {
  today: "2026-12-21",
  issues: [
    card,
    {
      ...card,
      _id: "i2",
      number: 228,
      key: "SP-0228",
      title: "Remittance backlog",
      sprintId: undefined,
      priority: "critical",
    },
  ],
  sprints: [s],
  waves: [
    { id: "w1", name: "Wave 1", goal: "Route sales", source: "Loren plan" },
  ],
  features: [
    { code: "F-117", name: "Van settlement and sign-off", waveId: "w1" },
  ],
  memberships: [
    {
      sprint_id: "s1",
      issue_id: "i1",
      wave_id: "w1",
      outcome: "active",
      exit_status: null,
      destination_id: null,
    },
  ],
};
beforeEach(() => {
  state.reviewChoice = null;
  state.section = "current";
  state.params = "";
  state.planning = planning;
  state.detail = detail;
});
it("partitions every original status exactly once", () => {
  expect(
    progress(
      [
        "draft",
        "ongoing_test",
        "for_retest",
        "dev_work_ongoing",
        "need_to_rectify",
        "awaiting_client_response",
        "completed",
      ].map((status) => ({ status: status as typeof card.status })),
    ),
  ).toEqual({ total: 7, done: 1, testing: 2, inProgress: 3, notStarted: 1 });
});
it("counts the inclusive three weeks, not an accidental fourth Monday", () => {
  expect(daysLeft(s, "2026-12-21")).toBe(21);
  expect(daysLeft(s, "2027-01-10")).toBe(1);
  expect(daysLeft(s, "2027-01-11")).toBe(0);
});
it("summary exposes all four progress groups, date range and real burn-up points", () => {
  const html = renderToStaticMarkup(
    <SprintSummary detail={detail} today="2026-12-21" />,
  );
  expect(html).toContain("21 days left");
  expect(html).toContain("Testing");
  expect(html).toContain("Not started");
  expect(html).toContain("2026-12-21: 0 done of 1");
  expect(html).toContain("Sprint work");
  expect(html).toContain(s.description);
  expect(html).not.toContain("NaN");
});
it("past summary uses frozen results even if an issue was finished later", () => {
  const d = {
    ...detail,
    sprint: { ...s, closedAt: "2027-01-10T10:00:00Z" },
    issues: [
      {
        ...detail.issues[0]!,
        status: "completed" as const,
        outcome: "rolled_over" as const,
        exitStatus: "for_retest" as const,
      },
    ],
  };
  const html = renderToStaticMarkup(
    <SprintSummary detail={d} today="2027-01-20" />,
  );
  expect(html).toContain('aria-valuenow="0"');
  expect(html).toContain("Finished");
});
it("new sprint defaults to three weeks and adds no required inputs", () => {
  const html = renderToStaticMarkup(
    <SprintEditor
      defaultStart="2027-01-11"
      busy={false}
      onSave={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(html).toContain('value="2027-01-31"');
  expect(html).not.toContain("required=");
});
it("new sprint uses today's Manila date across the UTC day boundary", () => {
  const now = vi
    .spyOn(Date, "now")
    .mockReturnValue(Date.parse("2026-12-20T16:01:00Z"));
  try {
    const html = renderToStaticMarkup(
      <SprintEditor busy={false} onSave={vi.fn()} onCancel={vi.fn()} />,
    );
    expect(html).toContain('value="2026-12-21"');
    expect(html).toContain('value="2027-01-10"');
    expect(html).not.toContain("required=");
  } finally {
    now.mockRestore();
  }
});
it("current page has one-line rows and excludes removed issues", () => {
  state.detail = {
    ...detail,
    issues: [
      ...detail.issues,
      {
        ...detail.issues[0]!,
        _id: "removed",
        title: "Moved elsewhere",
        outcome: "removed",
      },
    ],
  };
  const html = renderToStaticMarkup(<ProjectIssuesPage />);
  expect(html).toContain("Stock request");
  expect(html).not.toContain("Moved elsewhere");
  expect(html).toContain("Current sprint");
  expect(html).toContain("To next sprint");
});
it("backlog is unscheduled open work with all requested quick filters", () => {
  state.section = "backlog";
  const html = renderToStaticMarkup(<ProjectIssuesPage />);
  expect(html).toContain("Remittance backlog");
  expect(html).not.toContain('title="Stock request"');
  for (const filter of ["wave", "area", "priority", "reporter"])
    expect(html).toContain(`Filter ${filter}`);
  expect(html).toContain("Highest priority first");
});
it("wave page shows its source features, issue progress and sprint links", () => {
  state.section = "waves";
  state.params = "wave=w1";
  const html = renderToStaticMarkup(<ProjectIssuesPage />);
  expect(html).toContain("Van settlement and sign-off");
  expect(html).toContain("Loren plan");
  expect(html).toContain("0 of 2 issues done");
  expect(html).toContain("Sprints that worked on this wave");
});
it("review renders Pass/Fail, steps, video and pictures with a full export and print summary", () => {
  state.reviewChoice = "fail";
  const d = {
    ...detail,
    issues: [
      {
        ...detail.issues[0]!,
        reviews: [
          {
            id: "r",
            result: "fail" as const,
            comment: "Count differs",
            author: "Loren",
            createdAt: 0,
            attachments: [
              {
                _id: "proof",
                fileName: "proof.png",
                fileType: "image/png",
                fileSize: 100,
                kind: "image" as const,
                url: "/api/v1/issues/attachments/proof/content",
              },
            ],
          },
        ],
      },
    ],
  };
  const html = renderToStaticMarkup(
    <SprintReviewPage
      detail={d}
      access={{
        canRead: true,
        canWrite: true,
        canTriage: true,
        canManage: true,
        maxVideoBytes: 75000000,
      }}
      onSaved={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
  for (const label of [
    "Pass",
    "Fail — needs fix",
    "Screen recording, screenshot or photo",
    "Steps followed and result",
    "video/mp4",
    "video/webm",
    "video/quicktime",
    "Nothing is approved automatically",
    "Count differs",
    "proof.png",
    "Download",
    "Print summary",
  ])
    expect(html).toContain(label);
  expect(html).not.toContain("required=");
});
it("scope is editable independently of the goal and printed in full", () => {
  const editor = renderToStaticMarkup(
    <SprintEditor
      sprint={s}
      busy={false}
      onSave={vi.fn()}
      onCancel={vi.fn()}
    />,
  );
  expect(editor).toContain("Sprint work");
  expect(editor).toContain(s.description);
  expect(editor).not.toContain("required=");
  const html = renderToStaticMarkup(
    <SprintReviewPage
      detail={detail}
      access={{
        canRead: true,
        canWrite: true,
        canTriage: true,
        canManage: true,
        maxVideoBytes: 75000000,
      }}
      onSaved={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
  const printable = html.slice(html.indexOf('class="issue-review-print'));
  expect(printable).toContain(s.description);
  expect(printable).toContain(s.goal);
});

it("full review export includes every row, protects formulas and preserves multiline notes", () => {
  const d = {
    ...detail,
    issues: [
      {
        ...detail.issues[0]!,
        title: "=DANGEROUS",
        reviews: [
          {
            id: "r",
            result: "pass" as const,
            comment: 'first\nsecond "quoted"',
            author: "Loren",
            createdAt: 0,
            attachments: [],
          },
        ],
      },
    ],
  };
  const csv = reportCsv(reviewColumns(d), d.issues);
  expect(csv.startsWith("\uFEFF")).toBe(true);
  expect(csv).toContain("'=DANGEROUS");
  expect(csv).toContain('second ""quoted""');
  expect(csv).toContain("SP-0373");
});
it("shortcuts never hijack typing, modifiers or repeated keystrokes", () => {
  const e = {
    key: "c",
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    repeat: false,
    defaultPrevented: false,
  };
  expect(issueShortcut(e, false, true)).toBe("create");
  expect(issueShortcut({ ...e, key: "/" }, false, true)).toBe("search");
  expect(issueShortcut(e, true, true)).toBeNull();
  expect(issueShortcut({ ...e, metaKey: true }, false, true)).toBeNull();
  expect(issueShortcut(e, false, false)).toBeNull();
  expect(issueShortcut({ ...e, repeat: true }, false, true)).toBeNull();
});
it("sprint list and review show the same recorded counts and hide zeros", () => {
  const issue = {
    ...detail.issues[0]!,
    historySummary: { returnedForFix: 2, sprints: 3 },
    hasTestSteps: true,
    screenshotCount: 2,
    recordingCount: 1,
    fileCount: 3,
  };
  const list = renderToStaticMarkup(
    <PlanningList issues={[issue]} onOpen={vi.fn()} />,
  );
  const review = renderToStaticMarkup(
    <SprintReviewPage
      detail={{ ...detail, issues: [issue] }}
      access={{
        canRead: true,
        canWrite: true,
        canTriage: true,
        canManage: true,
        maxVideoBytes: 75000000,
      }}
      onSaved={vi.fn()}
      onOpen={vi.fn()}
    />,
  );
  for (const html of [list, review]) {
    expect(html).toContain("2 returns for fixing · 3 sprints");
    for (const word of ["Guide", "Screenshots 2", "Recording 1", "Files 3"])
      expect(html).toContain(word);
    expect(html.match(/href="\/issues\/373#how-to-test"/g)).toHaveLength(4);
    expect(html).not.toMatch(/Steps added|Proof attached/);
  }
  expect(review).toContain("Ready to test (1)");
  expect(review).toContain("No guide yet (0)");
  expect(
    renderToStaticMarkup(
      <PlanningList
        issues={[
          { ...issue, historySummary: { returnedForFix: 0, sprints: 0 } },
        ]}
        onOpen={vi.fn()}
      />,
    ),
  ).not.toContain("Recorded issue counts");
});
it("list pagination reaches beyond the old board cap instead of omitting backlog items", () => {
  const rows = Array.from({ length: 510 }, (_, n) => ({
    ...card,
    _id: `i${n}`,
    number: n + 1,
    key: `SP-${n + 1}`,
    title: `Row ${n + 1}`,
  }));
  const html = renderToStaticMarkup(
    <PlanningList issues={rows} onOpen={vi.fn()} />,
  );
  expect(html).toContain("510 issues · Page 1 of 17");
  expect(html).toContain("Next");
});

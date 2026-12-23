import { renderToStaticMarkup } from "react-dom/server";
import { getFunctionName } from "./coverage-model";
import { beforeEach, expect, it, vi } from "vitest";
import { CoverageDeadlines } from "./coverage-deadlines";

const state = vi.hoisted(() => ({
  calls: [] as { name: string; args: unknown }[],
  away: [] as unknown[],
}));
vi.mock("./coverage-data", () => ({
  useCoverageQuery: (ref: unknown, args: unknown) => {
    const name = getFunctionName(ref as never);
    state.calls.push({ name, args });
    if (name === "coverage/away:list") return state.away;
    if (name !== "coverage:summary") return undefined;
    return {
      deadlines: {
        localMonth: "2026-11",
        submissionOpensDate: "2026-10-25",
        submissionDueDate: "2026-10-31",
        approvalDueDate: "2026-11-07",
        submissionOpensAt: 0,
        submissionDueAt: 0,
        approvalDueAt: 0,
      },
      rows: [
        {
          profileId: "a",
          name: "Ana Seller",
          orgUnitId: "u",
          supervisorName: "Manager",
          state: "overdue",
          submittedLate: false,
          approvedLate: false,
        },
        {
          profileId: "b",
          name: "Ben Draft",
          orgUnitId: "u",
          planStatus: "draft",
          version: 1,
          state: "due",
          submittedLate: false,
          approvedLate: false,
        },
        {
          profileId: "c",
          name: "Cy Waiting",
          orgUnitId: "u",
          planStatus: "submitted",
          version: 2,
          supervisorName: "Manager",
          state: "approval_overdue",
          submittedLate: true,
          approvedLate: false,
        },
        {
          profileId: "d",
          name: "Di Done",
          orgUnitId: "u",
          planStatus: "approved",
          version: 1,
          approvalCapacity: "backup",
          state: "approved_late",
          submittedLate: false,
          approvedLate: true,
        },
      ].map((r) => ({
        ...r,
        status: r.planStatus ?? "not_started",
        awaitsMyApproval: false,
        action: { label: "Review plan", profileId: r.profileId },
      })),
      month: "2026-11",
    };
  },
  useCoverageMutation: () => vi.fn(),
}));

beforeEach(() => {
  state.calls = [];
  state.away = [];
});

it("shows the MCP calendar, the reminder list and late approvals", () => {
  const html = renderToStaticMarkup(
    <CoverageDeadlines
      localMonth="2026-11"
      profileId={"me" as never}
      canApprove={false}
    />,
  );
  expect(html).toContain(
    "Master Coverage Plan (MCP) deadlines · November 2026",
  );
  expect(html).toContain("Submit between 25 Oct 2026 and 31 Oct 2026");
  expect(html).toContain("approves by 7 Nov 2026");
  for (const label of [
    "Ana Seller",
    "Ben Draft",
    "Cy Waiting",
    "Di Done",
    "Not started",
    "Draft",
    "Supervisor",
    "Manager",
    "Submitted late",
    "Approval late",
    "Backup approver (supervisor away)",
    "Approved late",
    "Submit by",
    "Approve by",
    "Download",
  ])
    expect(html.includes(label), label).toBe(true);
  expect(html.includes('data-report-table="coverage-deadlines"')).toBe(true);
  expect(html.includes("My away periods")).toBe(false);
  expect(state.calls.find((c) => c.name === "coverage:summary")?.args).toEqual({
    month: "2026-11",
  });
});

it("lets an MCP approver record their own away periods", () => {
  state.away = [
    {
      _id: "away-1",
      effectiveFrom: Date.parse("2026-10-31T16:00:00Z"),
      effectiveTo: Date.parse("2026-11-03T16:00:00Z"),
      reason: "Annual leave",
    },
  ];
  const html = renderToStaticMarkup(
    <CoverageDeadlines
      localMonth="2026-11"
      profileId={"me" as never}
      canApprove
    />,
  );
  expect(html).toContain("My away periods");
  expect(html).toContain("1 Nov 2026 – 3 Nov 2026");
  expect(html).toContain("Annual leave");
  expect(html).toContain("Add away period");
  expect(
    state.calls.find((c) => c.name === "coverage/away:list")?.args,
  ).toMatchObject({ profileId: "me" });
});

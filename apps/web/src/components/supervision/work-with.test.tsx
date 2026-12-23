import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WorkWithCadenceView, WorkWithEditorView } from "./work-with";
import { cadenceCell, shortDate, statusTone } from "./work-with-model";
import { DataTable } from "../list-page/data-table";
import { rowFacts } from "../list-page/row-facts";

vi.mock("../list-page/data-table", async (importOriginal) => {
  const real = await importOriginal<typeof import("../list-page/data-table")>();
  return { ...real, DataTable: vi.fn(real.DataTable) };
});

/** The props the shared table with this id was drawn with. */
function tableProps(id: string) {
  const call = vi.mocked(DataTable).mock.calls.find(([p]) => p.id === id);
  if (!call) throw new Error(`No table ${id}`);
  return call[0];
}

const trainer = {
  profileId: "p1",
  name: "Dina",
  employeeCode: "E-9",
  positionLabel: "Distributor Specialist",
  orgUnitId: "u1",
  direct: true,
  weeklyMin: 4,
  monthlyMin: 16,
  weekCount: 2,
  monthCount: 3,
  openCount: 1,
  weekState: "on_track",
  monthState: "on_track",
  sourceRef: "memo 2026-01-20 §III",
};
const session = {
  sessionId: "s1",
  serviceDate: "2026-09-30",
  trainerProfileId: "p1",
  trainerName: "Dina",
  traineeProfileId: "p2",
  traineeName: "Ana",
  objective: "sales_validation",
  mode: "truck",
  truckReference: "TRK-7",
  status: "open",
};
const cadence = {
  week: { start: "2026-09-28", end: "2026-10-04" },
  month: { start: "2026-09-01", end: "2026-09-30" },
  truncated: false,
  trainers: [
    trainer,
    {
      ...trainer,
      profileId: "p3",
      name: "Eli",
      positionLabel: "Channel Development Specialist",
      weeklyMin: 3,
      monthlyMin: 12,
      weekCount: 0,
      monthCount: 12,
      openCount: 0,
      weekState: "behind",
      monthState: "met",
    },
  ],
  sessions: [
    session,
    { ...session, sessionId: "s2", status: "completed", mode: "booking" },
  ],
};
const detail = {
  session: {
    _id: "s1",
    _creationTime: 1,
    organizationId: "sunpride",
    trainerProfileId: "p1",
    traineeProfileId: "p2",
    orgUnitId: "u1",
    serviceDate: "2026-09-30",
    objective: "sales_validation",
    mode: "truck",
    truckReference: "TRK-7",
    status: "open",
    observations: [{ area: "bcp", item: "Greet", rating: "met" }],
    createdBy: "x",
    createdAt: 1,
    updatedBy: "x",
    updatedAt: 1,
  },
  trainerName: "Dina",
  traineeName: "Ana",
  mcp: { planned: 3, done: 1 },
  gaps: [
    {
      code: "mcp_unfinished",
      label: "The trainee has not finished the day's MCP",
    },
  ],
  canEdit: true,
};

describe("work-with view rules", () => {
  it("tones cadence by state and formats dates", () => {
    expect(cadenceCell(4, 4, "met")).toEqual({ label: "4/4", tone: "success" });
    expect(cadenceCell(1, 4, "behind")).toEqual({
      label: "1/4 · behind",
      tone: "danger",
    });
    expect(cadenceCell(1, 4, "on_track").tone).toBe("warning");
    expect(cadenceCell(2, null, "no_standard").label).toBe("2");
    expect(shortDate("2026-09-28")).toBe("28 Sep");
    expect(statusTone("completed")).toBe("success");
  });
});

describe("work-with screens", () => {
  it("shows each trainer's week and month against the minimum", () => {
    const onOpen = vi.fn();
    const html = renderToStaticMarkup(
      <WorkWithCadenceView data={cadence as never} onOpen={onOpen} />,
    );
    expect(html).toContain("Work-With cadence");
    expect(html).toContain("Week of 28 Sep");
    const dina = rowFacts(html, "p1");
    expect(dina).toContain("|Week of 28 Sep: 2|");
    expect(dina).toContain("|Weekly minimum: 4|");
    expect(dina).toContain("|Week standing: On track|");
    expect(dina).toContain("|Month: 3|");
    expect(dina).toContain("|Monthly minimum: 16|");
    expect(dina).toContain("|Month standing: On track|");
    const eli = rowFacts(html, "p3");
    expect(eli).toContain("|Week of 28 Sep: 0|");
    expect(eli).toContain("|Weekly minimum: 3|");
    expect(eli).toContain("|Week standing: Behind|");
    expect(eli).toContain("|Month: 12|");
    expect(eli).toContain("|Monthly minimum: 12|");
    expect(eli).toContain("|Month standing: Met|");
    const open = rowFacts(html, "s1");
    expect(open).toContain("|With: Ana|");
    expect(open).toContain("|Date: 30 Sep|");
    expect(open).toContain("|Objective: Sales and validation|");
    expect(open).toContain("|Mode: Truck TRK-7|");
    expect(rowFacts(html, "s2")).toContain("|Status: Done|");
    // No separate Open button: the row opens that session.
    const table = tableProps("work-with-sessions");
    table.onRow!(table.rows.find((row) => row.id === "s1")!);
    expect(onOpen).toHaveBeenCalledExactlyOnceWith("s1");
  });

  it("asks the trainer for the sales objective's review, SWOT and truck ride", () => {
    const html = renderToStaticMarkup(
      <WorkWithEditorView
        detail={detail as never}
        save={vi.fn()}
        complete={vi.fn()}
        cancel={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(html).toContain("Still needed to complete");
    expect(html).toContain("not finished the day&#x27;s MCP");
    expect(html).toContain("MCP 1/3");
    expect(html).toContain("Daily Productive Sales Report");
    expect(html).toContain('aria-label="Threats"');
    expect(html).toContain("Rode with truck TRK-7");
    expect(html).toContain("Save and complete");
    expect(html).not.toContain('aria-label="Training log"');
  });

  it("shows a training session read-only to anyone but its trainer", () => {
    const html = renderToStaticMarkup(
      <WorkWithEditorView
        detail={
          {
            ...detail,
            canEdit: false,
            gaps: [],
            session: {
              ...detail.session,
              objective: "training",
              mode: "booking",
              status: "completed",
              trainingLog: {
                topics: "BCP",
                tradeDevelopment: "Displays",
                discussedWithTrainee: true,
              },
            },
          } as never
        }
        save={vi.fn()}
        complete={vi.fn()}
        cancel={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(html).toContain('aria-label="Training log"');
    expect(html).toContain("Reviewed and discussed with the trainee");
    expect(html).not.toContain("Save and complete");
    expect(html).not.toContain("Add BCP");
  });
});

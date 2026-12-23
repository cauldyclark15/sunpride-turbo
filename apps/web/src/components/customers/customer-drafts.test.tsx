import { ApiError } from "../../lib/api/errors";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  CustomerDraftList,
  CustomerDraftRows,
  type SharedCustomerDraft,
} from "./customer-drafts";

const data = vi.hoisted(() => ({
  response: { rows: [] as SharedCustomerDraft[], hasMore: false },
  error: null as { message: string } | null,
}));
vi.mock("../../lib/api", () => ({
  useApi: () => ({ data: data.response, error: data.error }),
}));
vi.mock("./customer-editor", () => ({
  useCustomerReference: () => ({ enrollmentFields: [] }),
}));
const draft = (
  id: string,
  profile: SharedCustomerDraft["profile"] = {},
): SharedCustomerDraft => ({
  id,
  profile,
  status: "draft",
  canApprove: false,
  addedByName: "Sample salesman",
  updatedAt: 1795651200000,
});

describe("SP-0244 office drafts", () => {
  it("shows unnamed and partly typed customers read-only, with no approval/edit action", () => {
    const out = renderToStaticMarkup(
      <CustomerDraftRows
        rows={[
          draft("one"),
          draft("two", {
            form: {
              registeredName: "Sample draft",
              firstName: "Ana",
              email: "unfinished@",
              mobileNo: "09",
            },
            details: { creditLimit: "1." },
            sameAsCustomer: false,
            shipToParty: "Separate delivery",
          }),
        ]}
      />,
    );
    expect(out).toContain("Unnamed customer");
    expect(out).toContain("Sample draft");
    expect(out).toContain("unfinished@");
    expect(out).toContain("Separate delivery");
    expect(out).toContain("Finish on the phone, then Submit for approval.");
    expect(out).toContain("Not taken yet");
    expect(out).toContain("Not set yet");
    expect(out).not.toMatch(/<button|<input|<form|\/approve|\/amend/);
  });
  it("does not infer submission from a named saved draft", () => {
    const out = renderToStaticMarkup(
      <CustomerDraftRows
        rows={[
          draft("complete", {
            form: { registeredName: "Completed but not submitted" },
          }),
        ]}
      />,
    );
    expect(out).not.toMatch(/<button|\/approve/);
    expect(out).toContain("Finish on the phone, then Submit for approval.");
  });
  it("keeps previously saved draft customers read only without saying their number is absent", () => {
    const out = renderToStaticMarkup(
      <CustomerDraftRows
        rows={[{ ...draft("older"), customerCode: "PROV-123" }]}
      />,
    );
    expect(out).toContain("Previously saved as PROV-123");
    expect(out).not.toContain("No customer code has been assigned");
    expect(out).not.toMatch(/<button|<input|\/approve/);
  });
  it("explains when drafts become visible and keeps more than one row", () => {
    data.response = {
      rows: Array.from({ length: 56 }, (_, i) =>
        draft(String(i), { form: { registeredName: `Sample draft ${i}` } }),
      ),
      hasMore: false,
    };
    const out = renderToStaticMarkup(<CustomerDraftList />);
    expect(out).toContain("Drafts appear when phones send them");
    expect(out).toContain("Sample draft 0");
    expect(out).toContain("Sample draft 49");
    expect(out).not.toContain("Sample draft 55</");
    expect(out).toContain("56 drafts");
    expect(out).toContain('data-testid="list-pages"');
  });
  it("shows a failed read instead of an empty success message", () => {
    data.error = new ApiError({
      code: "server_error",
      message: "Could not finish. Check details, then try again.",
    });
    const out = renderToStaticMarkup(<CustomerDraftList />);
    expect(out).toContain('role="alert"');
    expect(out).toContain("Could not load drafts. Try again.");
    expect(out).not.toContain("No customer drafts");
    data.error = null;
  });
});

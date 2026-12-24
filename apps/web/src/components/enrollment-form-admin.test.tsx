import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ENROLLMENT_KINDS,
  validateEnrollment,
} from "@sunpride/customer-master";

// Render the record editor callback as open, alongside its actual shared table.
vi.mock("./list-page/setup-records", async (original) => {
  const actual = await original<typeof import("./list-page/setup-records")>();
  type Props = Parameters<typeof actual.SetupRecords>[0];
  return {
    ...actual,
    SetupRecords: (props: Props) => (
      <div>
        <actual.SetupRecords {...props} />
        {props.rows?.map((row, i) => (
          <div key={i}>{props.children?.(row)}</div>
        ))}
      </div>
    ),
  };
});
vi.mock("../lib/auth", () => ({ usePermissions: () => ({ can: () => true }) }));
vi.mock("../lib/api", () => ({
  apiFetch: vi.fn(),
  mutate: vi.fn(),
  useApi: () => ({ data: undefined }),
}));

const { FormEditor, ENROLLMENT_SAVED, reorderEnrollment } =
  await import("./enrollment-form-admin");

const field = {
  key: "cf_00000000000000000000000000000001",
  label: "Store size sqm",
  kind: "number",
  choices: [],
  requiredChannels: [],
  requiredTypes: [],
};

const optionalNotice =
  "All added questions are optional for every channel and customer type.";

describe("Setup > Enrollment form (SP-0229)", () => {
  it("sits in a Setup card with labelled fields and button-styled actions", () => {
    const html = renderToStaticMarkup(
      <FormEditor initial={{ revision: 1, fields: [field] }} />,
    );
    expect(html).toContain('aria-label="Enrollment form"');
    expect(html).toContain("rounded-2xl");
    expect(html).toContain("Field 1 · Store size sqm");
    expect(html).toMatch(
      /<button[^>]*class="[^"]*rounded-lg[^"]*"[^>]*>Move up</,
    );
    expect(html).toContain("Field name");
    expect(html).toContain(optionalNotice);
  });
  it.each([false, true])(
    "does not offer ineffective requirements for any field type (old settings: %s)",
    (oldSettings) => {
      const fields = ENROLLMENT_KINDS.map((kind, i) => ({
        ...field,
        key: `cf_${String(i).padStart(32, "0")}`,
        label: `Sample ${kind}`,
        kind,
        choices: kind === "choice" ? ["Small", "Large"] : [],
        requiredChannels: oldSettings ? ["50"] : [],
        requiredTypes: oldSettings ? ["Sole Proprietor"] : [],
      }));
      const html = renderToStaticMarkup(
        <FormEditor initial={{ revision: 1, fields }} />,
      );
      expect(html).toContain(optionalNotice);
      expect(html).not.toContain("Required for channels");
      expect(html).not.toContain("Required for customer types");
      // The shared table's row ticks are the only checkboxes left on the page.
      for (const box of html.match(/<input[^>]*type="checkbox"[^>]*>/g) ?? [])
        expect(box).toContain('aria-label="Select');
      for (const f of fields) expect(html).toContain(f.label);
      expect(html).toContain("Choices shown for new answers");
      expect(html).toContain("Save enrollment form");
      expect(
        validateEnrollment(
          fields,
          {},
          {
            distributionChannelCode: "50",
            typeOfBusiness: "Sole Proprietor",
          },
        ).errors,
      ).toEqual([]);
    },
  );
  it("explains optional questions before any have been added", () => {
    const html = renderToStaticMarkup(
      <FormEditor initial={{ revision: 1, fields: [] }} />,
    );
    expect(html).toContain(optionalNotice);
    expect(html).toContain("Add field");
    expect(html).toContain("No additional fields yet.");
  });
  it("shows the saved confirmation after the editor reloads", () => {
    const html = renderToStaticMarkup(
      <FormEditor
        initial={{ revision: 2, fields: [field] }}
        notice={ENROLLMENT_SAVED}
      />,
    );
    expect(html).toContain('role="status"');
    expect(html).toContain("Saved. On the Field app");
  });
  it("reorders fields", () => {
    const b = { ...field, key: "b" };
    expect(reorderEnrollment([field, b], 1, 0).map((f) => f.key)).toEqual([
      "b",
      field.key,
    ]);
  });
});

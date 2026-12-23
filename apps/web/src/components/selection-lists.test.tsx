import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  BusinessChoiceSelect,
  SelectionForm,
  SelectionLists,
  selectionSaveBody,
} from "./selection-lists";

vi.mock("../lib/api", () => ({
  mutate: vi.fn(),
  useLive: vi.fn(),
  useApi: () => ({
    data: {
      lists: [
        { key: "unit", name: "Units of measure" },
        { key: "type_of_business", name: "Types of business" },
      ],
      rows: [
        {
          id: "one",
          name: "SAMPLE Case",
          code: "CS",
          active: false,
          updatedAt: "v1",
        },
      ],
      parents: [],
    },
  }),
}));
const row = {
  id: "one",
  name: "SAMPLE Case",
  code: "CS",
  active: false,
  updatedAt: "v1",
};
const data = (values: Record<string, string>) => ({
  get: (key: string) => values[key] ?? null,
});

describe("office selection lists", () => {
  it("shows add, edit, hide/show, hidden state and links to existing Setup screens", () => {
    const html = renderToStaticMarkup(<SelectionLists />);
    for (const words of [
      'data-testid="list-add"',
      "Edit SAMPLE Case",
      "Show SAMPLE Case",
      "Inactive",
      "Types of business",
      "Old records keep their saved choice.",
    ])
      expect(html).toContain(words);
    for (const section of [
      "store-work",
      "non-visit-activities",
      "territory-reasons",
      "field-masters",
      "enrollment-form",
    ])
      expect(html).toContain(`/admin?section=${section}`);
  });
  it("preserves hidden state, stable identity and version when editing without asking for a reason", () => {
    expect(
      selectionSaveBody(
        "unit",
        data({ name: "SAMPLE new name", code: "MUST-NOT-REKEY" }),
        row,
      ),
    ).toEqual({
      list: "unit",
      id: "one",
      name: "SAMPLE new name",
      active: false,
      baseUpdatedAt: "v1",
    });
    const html = renderToStaticMarkup(
      <SelectionForm
        spec={{ key: "unit", name: "Units" }}
        current={row}
        parents={[]}
        onSaved={() => {}}
        onCancel={() => {}}
      />,
    );
    expect(html).not.toContain('name="code"');
    expect(html).not.toContain('name="reason"');
    expect(html).toContain("Cancel");
  });
  it("keeps leading zeroes and parent selections exactly as typed", () => {
    expect(
      selectionSaveBody(
        "customer_group_2",
        data({
          name: "SAMPLE",
          code: "0007",
          salesOrgCode: "1000",
          channelCode: "41",
          group1Code: "RSF",
        }),
        null,
      ),
    ).toMatchObject({
      code: "0007",
      salesOrgCode: "1000",
      channelCode: "41",
      group1Code: "RSF",
    });
  });
  it("does not offer a hidden choice for new products; retained products keep their selected value", () => {
    const choices = [{ code: "shown", name: "SAMPLE shown" }];
    expect(
      renderToStaticMarkup(
        <BusinessChoiceSelect name="category" rows={choices} />,
      ),
    ).not.toContain("hidden");
    const retained = renderToStaticMarkup(
      <BusinessChoiceSelect name="category" rows={choices} value="hidden" />,
    );
    expect(retained).toContain('value="hidden" selected=""');
    expect(retained).toContain("hidden (saved choice)");
    expect(
      renderToStaticMarkup(
        <BusinessChoiceSelect name="category" rows={undefined} />,
      ),
    ).toContain("Loading choices…");
  });
  it("new choices use sensible unit defaults without an additional required reason", () => {
    expect(
      selectionSaveBody(
        "unit",
        data({ name: "SAMPLE Pack", dimension: "count", decimalPlaces: "0" }),
        null,
      ),
    ).toMatchObject({ dimension: "count", decimalPlaces: 0, code: "" });
  });
});

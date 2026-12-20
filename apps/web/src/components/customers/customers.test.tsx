import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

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

import { CustomerForm, type GeoLists } from "./customer-form";
import { CustomerListView } from "./customer-list";
import { CustomerEditorView, duplicateQuery } from "./customer-editor";
import {
  ADP_KEYS,
  FIELDS,
  SHIP_TO_FIELDS,
  awaitsApproval,
  statusLabel,
  statusTone,
  addShipTo,
  checkDraft,
  emptyDraft,
  fieldErrorsFrom,
  generatedAddress,
  indexReference,
  removeShipTo,
  requiredMarks,
  setField,
  withSuggestedPostal,
  setShipTo,
  toPayload,
  type Customer,
  type CustomerRow,
  type Draft,
  type RefOption,
} from "./model";
import { OWNER_PAGES } from "../../config/navigation";
import { STORE_TABS } from "../cockpit/pages/stores-list";
import { newTabHeading } from "../cockpit/pages/stores";

/** A small slice of Sunpride's lists (real codes from the client's workbook). */
const ref = (
  list: string,
  code: string,
  name: string,
  parent: Partial<RefOption> = {},
): RefOption => ({ list, code, name, active: true, ...parent });
const LISTS: RefOption[] = [
  ref("sales_organization", "1000", "SFI"),
  ref("sales_organization", "2000", "ARI"),
  ref("sales_office", "100", "SFI Cebu", { salesOrgCode: "1000" }),
  ref("sales_office", "200", "ARI Cebu", { salesOrgCode: "2000" }),
  ref("distribution_channel", "10", "Key Accounts", { salesOrgCode: "1000" }),
  ref("distribution_channel", "30", "General Trade", { salesOrgCode: "1000" }),
  ref("distribution_channel", "40", "Distributive Trade", {
    salesOrgCode: "1000",
  }),
  ref("distribution_channel", "50", "Services", { salesOrgCode: "1000" }),
  ref("distribution_channel", "20", "Food Service", { salesOrgCode: "2000" }),
  ref("delivering_plant", "1000", "Cebu Production", { salesOrgCode: "1000" }),
  ref("delivering_plant", "2000", "ARI Plant", { salesOrgCode: "2000" }),
  ref("customer_group_1", "KAS", "Supermarket", {
    salesOrgCode: "1000",
    channelCode: "10",
  }),
  ref("customer_group_1", "GTS", "Sari-sari", {
    salesOrgCode: "1000",
    channelCode: "30",
  }),
  ref("customer_group_1", "DTD", "Distributor", {
    salesOrgCode: "1000",
    channelCode: "40",
  }),
  ref("customer_group_1", "FSR", "Restaurant", {
    salesOrgCode: "2000",
    channelCode: "20",
  }),
  ref("customer_group_2", "SMK", "Supermarket Chain", {
    salesOrgCode: "1000",
    channelCode: "10",
    group1Code: "KAS",
  }),
  ref("customer_group_2", "SSS", "Sari-Sari Store", {
    salesOrgCode: "1000",
    channelCode: "30",
    group1Code: "GTS",
  }),
  ref("customer_group_2", "DTS", "Sub-distributor", {
    salesOrgCode: "1000",
    channelCode: "40",
    group1Code: "DTD",
  }),
  ref("customer_group", "74", "NO GROUP"),
  ref("tax_classification", "1", "Liable for Taxes"),
  ref("type_of_business", "Sole Proprietor", "Sole Proprietor"),
  ref("payment_terms", "0003", "Due in 7 days"),
  ref("pricing_procedure", "2", "Standard Inclusive Tax"),
  ref("country", "PH", "Philippines"),
];
const index = indexReference(LISTS);
const GEO: GeoLists = {
  regions: [{ code: "0700000000", name: "Region VII (Central Visayas)" }],
  provinces: [{ code: "0702200000", name: "Cebu" }],
  municipalities: [{ code: "0730600000", name: "City of Cebu" }],
  barangays: [{ code: "0730600003", name: "Apas" }],
  postalCodes: [{ code: "6000", name: "Cebu City" }],
};

const fill = (d: Draft, pairs: [string, string, string?][]) =>
  pairs.reduce((acc, [k, v, n]) => setField(acc, k, v, n), d);

/** Everything the sheet requires, for channel 30 (General Trade). */
function completeDraft(): Draft {
  let d = fill(emptyDraft(), [
    ["registeredName", "Rosa Dela Cruz"],
    ["customerName", "Aling Rosa Store"],
    ["firstName", "Aling Rosa"],
    ["lastName", "Store"],
    ["mobileNo", "09171234567"],
    ["taxClassificationCode", "1"],
    ["regionCode", "0700000000", "Region VII (Central Visayas)"],
    ["provinceCode", "0702200000", "Cebu"],
    ["municipalityCode", "0730600000", "City of Cebu"],
    ["barangayCode", "0730600003", "Apas"],
    ["houseNo", "12"],
    ["street1", "Gorordo Ave"],
    ["postalCode", "6000"],
    ["salesOrgCode", "1000"],
    ["salesOfficeCode", "100"],
    ["distributionChannelCode", "30"],
    ["customerGroup1Code", "GTS"],
    ["customerGroup2Code", "SSS"],
    ["customerGroupCode", "74"],
    ["typeOfBusiness", "Sole Proprietor"],
    ["paymentTermsCode", "0003"],
    ["pricingProcedureCode", "2"],
    ["deliveringPlantCode", "1000"],
  ]);
  d = { ...d, latitude: "10.3312", longitude: "123.9056" };
  return setShipTo(d, 0, "contactPerson", "Rosa");
}

const form = (
  d: Draft,
  extra: Partial<Parameters<typeof CustomerForm>[0]> = {},
) =>
  renderToStaticMarkup(
    <CustomerForm
      draft={d}
      onChange={() => undefined}
      index={index}
      geo={GEO}
      {...extra}
    />,
  );

describe("Customers label (customer = store)", () => {
  it("the owner nav, the tab and the list say Customers, never Stores", () => {
    const page = OWNER_PAGES.find((p) => p.id === "stores")!;
    expect(page.label).toBe("Customers");
    expect(page.href).toBe("/customers");
    expect(STORE_TABS[0].label).toBe("Customer List");
    expect(STORE_TABS[1].label).toBe("Prospects");
    expect(STORE_TABS.slice(2, 4).map((t) => t.label)).toEqual([
      "Drafts",
      "Not Approved",
    ]);
    const row: CustomerRow = {
      id: "o1",
      code: "SP000123",
      customerName: "Aling Rosa Store",
      registeredName: "Rosa Dela Cruz",
      customerAddress: null,
      status: "prospect",
      enrolmentStatus: "provisional",
      completeness: "draft",
      salesOrgCode: "1000",
      salesOfficeCode: "100",
      distributionChannelCode: "30",
      distributionChannelName: "General Trade",
      customerGroup1Code: null,
      customerGroup1Name: null,
      customerGroup2Code: null,
      customerGroup2Name: null,
      customerGroupCode: "74",
      customerGroupName: "NO GROUP",
      municipalityName: "City of Cebu",
      barangayName: "Apas",
      territoryName: null,
    };
    const html = renderToStaticMarkup(
      <CustomerListView
        index={index}
        rows={[row]}
        total={1}
        approvalTotal={7}
        statusCounts={{ all: 1, active: 0, inactive: 0, prospect: 1 }}
        page={1}
        q=""
        status={null}
        filters={{ salesOrgCode: "1000" }}
        canAdd
        onSearch={() => undefined}
        onPage={() => undefined}
        onAdd={() => undefined}
        onStatus={() => undefined}
        onFilter={() => undefined}
        onEdit={() => undefined}
        customerHref={(r) => `/customers/customer?storeId=${r.id}`}
      />,
    );
    for (const h of [
      "Customer Code",
      "Customer Name",
      "Registered Name",
      "Distribution Channel",
      "Customer Group",
      "Sales Office",
      "Municipality",
      "Status",
    ])
      expect(html).toContain(h);
    expect(html).toContain("General Trade (30)");
    expect(html).toContain("SFI Cebu (100)");
    expect(html).toContain("Waiting for approval");
    expect(html).toContain('href="/customers/customer?storeId=o1"');
    expect(html).toContain(">Complete<");
    expect(html).toContain("Channels · this page (1 of 1)");
    expect(html).toMatch(/Awaiting approval<\/dt><dd[^>]*>7<\/dd>/);
    const summary = [
      ...html.matchAll(/<summary[^>]*>([\s\S]*?)<\/summary>/g),
    ].find((match) => match[1]!.includes("Rosa Dela Cruz"))![1]!;
    expect(summary).toContain("Rosa Dela Cruz");
    expect(summary).not.toContain("Customer Code");
    expect(summary).not.toContain(">Complete<");
    expect(html).not.toMatch(/>Stores?</);
    // Filters: Sales Office narrowed to the chosen Sales Organization.
    expect(html).toContain("SFI Cebu (100)");
    expect(html).not.toContain("ARI Cebu (200)");
  });
});

describe("SP-0246 optional postal suggestions", () => {
  it("saves complete customers without a ZIP and accepts an unlisted four-digit ZIP", () => {
    for (const postal of ["", " \t ", "9999", "0123"]) {
      const d = setField(completeDraft(), "postalCode", postal);
      expect(checkDraft(index, d, "complete")).toEqual({});
      expect(toPayload(d).postalCode).toBe(postal.trim() || null);
      expect(requiredMarks(index, d).postalCode).toBe(false);
    }
  });
  it("uses the only town ZIP, or a known area, and clears the previous barrio's ZIP", () => {
    const d = setField(
      completeDraft(),
      "barangayCode",
      "new-barrio",
      "New Barrio",
    );
    expect(d.values.postalCode).toBe("");
    expect(withSuggestedPostal(d, GEO.postalCodes).values.postalCode).toBe(
      "6000",
    );
    const areas = [
      { code: "1001", name: "1001 New Barrio", area: "New Barrio" },
      { code: "1002", name: "1002 Other", area: "Other" },
    ];
    const filled = withSuggestedPostal(d, areas);
    expect(filled.values.postalCode).toBe("1001");
    expect(filled.values.customerAddress).toContain("Cebu 1001");
    const other = setField(filled, "barangayCode", "unknown", "Unknown");
    expect(withSuggestedPostal(other, areas).values.postalCode).toBe("");
    expect(withSuggestedPostal(d, []).values.postalCode).toBe("");
  });
  it("renders a searchable free-entry ZIP, including when the town list is empty", () => {
    const html = form(setField(completeDraft(), "postalCode", "9999"));
    expect(html).toMatch(
      /<input[^>]*id="cm-postalCode"[^>]*list="cm-postalCode-options"[^>]*value="9999"/,
    );
    expect(html).toContain('<datalist id="cm-postalCode-options">');
    expect(html).toContain('value="6000"');
    const empty = form(emptyDraft(), { geo: { ...GEO, postalCodes: [] } });
    const control =
      empty.match(/<input[^>]*id="cm-postalCode"[^>]*>/)?.[0] ?? "";
    expect(control).not.toMatch(/\sdisabled(?:=""|(?=[ >]))/);
    expect(control).not.toMatch(/\srequired(?:=""|(?=[ >]))/);
  });
});

describe("customer form follows the client's sheet", () => {
  it("SP-0386 puts coordinate feedback beside the inputs instead of below the map", () => {
    const html = form(emptyDraft(), {
      errors: { coordinates: "Check this location." },
      pinSlot: <div>Map preview</div>,
    });
    expect(html.indexOf("Check this location.")).toBeLessThan(
      html.indexOf('aria-label="Latitude"'),
    );
    expect(html.indexOf("Check this location.")).toBeLessThan(
      html.indexOf("Map preview"),
    );
    expect([
      ...html.matchAll(/aria-describedby="cm-coordinates-error"/g),
    ]).toHaveLength(2);
    expect([...html.matchAll(/id="cm-coordinates-error"/g)]).toHaveLength(1);
  });

  it("SP-0386 keeps names visible, folds optional sections and retains every field", () => {
    const html = form(emptyDraft());
    const optional = [
      ...html.matchAll(
        /<details[^>]*data-testid="customer-optional-section"[^>]*>/g,
      ),
    ];
    expect(optional).toHaveLength(4);
    for (const [tag] of optional) expect(tag).not.toMatch(/\sopen(?:=|\s|>)/);
    expect(html).toMatch(/<summary[^>]*>Customer reference<\/summary>/);
    expect(html).toContain('id="cm-registeredName"');
    expect(html).toContain('id="cm-customerName"');
    for (const id of [
      "street1",
      "salesOrgCode",
      "paymentTermsCode",
      "deliveringPlantCode",
    ])
      expect(html).toContain(`id="cm-${id}"`);
    expect(html).toContain("· Optional");
    expect(html).toContain("min-h-11");
  });

  it("shows the six sections in order with the client's labels", () => {
    const html = form(fill(emptyDraft(), [["distributionChannelCode", ""]]));
    const order = [
      "Customer General Information",
      "Customer Location",
      "Customer Assignment",
      "Payment Arrangement",
      "Delivery Arrangement",
    ].map((s) => html.indexOf(`data-section="${s}"`));
    expect(order.every((i) => i > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    for (const label of [
      "Registered Name",
      "TIN number",
      "Tax Classification",
      "Room No. / Stall No.",
      "Geographical Coordinates",
      "Customer Grp 1",
      "Customer Grp 2",
      "Terms of payment",
      "Customer Pricing Procedure",
      "Delivering Plant",
      "Ship-to Party",
    ])
      expect(html).toContain(label);
    // Field order inside a section is the sheet's order.
    expect(html.indexOf("Registered Name")).toBeLessThan(
      html.indexOf("Trade Name"),
    );
    expect(html.indexOf("Terms of payment")).toBeLessThan(
      html.indexOf("Credit Limit"),
    );
  });

  it("SP-0260 accepts longer TIN branches without truncating the form or save payload", () => {
    for (const tin of [
      "001-002-003-0012",
      "0010020030012",
      "001-002-003-00123",
      "00100200300123",
    ]) {
      const d = setField(completeDraft(), "tin", tin);
      expect(checkDraft(index, d, "complete")).toEqual({});
      expect(toPayload(d).tin).toBe(tin);
      const control = form(d).match(/<input[^>]*id="cm-tin"[^>]*>/)?.[0] ?? "";
      expect(control).toContain(`value="${tin}"`);
      expect(control).not.toContain("maxLength");
      expect(form(d)).toContain("optional 3 to 5-digit branch code");
    }
  });

  it("dropdowns show Description (Code) and wait for their parent", () => {
    const none = form(emptyDraft());
    expect(none).toContain("Choose Sales Organization first");
    const html = form(fill(emptyDraft(), [["salesOrgCode", "1000"]]));
    expect(html).toContain("General Trade (30)");
    expect(html).toContain("SFI Cebu (100)");
    expect(html).not.toContain("ARI Cebu (200)");
    expect(html).toContain("Due in 7 days (0003)");
    expect(html).toContain("Choose Distribution Channel first");
  });

  it("only channel 40 shows the ADP Specific block", () => {
    const dt = form(
      fill(emptyDraft(), [
        ["salesOrgCode", "1000"],
        ["distributionChannelCode", "40"],
      ]),
    );
    expect(dt).toContain('data-section="ADP Specific"');
    expect(dt).toContain("Distributor Salesman Code");
    const gt = form(
      fill(emptyDraft(), [
        ["salesOrgCode", "1000"],
        ["distributionChannelCode", "30"],
      ]),
    );
    expect(gt).not.toContain("ADP Specific");
    expect(gt).not.toContain("Distributor Code");
  });

  it("disables Customer Grp 1/2 when the chain has none", () => {
    const services = form(
      fill(emptyDraft(), [
        ["salesOrgCode", "1000"],
        ["distributionChannelCode", "50"],
      ]),
    );
    expect(services).toContain("None for this channel");
    const food = form(
      fill(emptyDraft(), [
        ["salesOrgCode", "2000"],
        ["distributionChannelCode", "20"],
        ["customerGroup1Code", "FSR"],
      ]),
    );
    expect(food).toContain("None for this group");
  });
});

describe("SP-0252 Sales Partner is automatic, not a dropdown", () => {
  const withAgent = indexReference([
    ...LISTS,
    ref("sales_partner", "EMP-7", "Juan Agent"),
    ref("sales_partner", "EMP-8", "Other Agent"),
  ]);
  it("shows the saved Sales Partner as text, with no dropdown to change it", () => {
    const html = renderToStaticMarkup(
      <CustomerForm
        draft={fill(emptyDraft(), [["salesPartnerCode", "EMP-7"]])}
        onChange={() => undefined}
        index={withAgent}
        geo={GEO}
      />,
    );
    expect(html).toContain('data-testid="sales-partner-text"');
    expect(html).toContain("Juan Agent");
    expect(html).not.toContain('<select id="cm-salesPartnerCode"');
    expect(html).not.toContain("Other Agent");
  });
  it("a new customer says it is set automatically", () => {
    expect(form(emptyDraft())).toContain("Person who added this customer");
  });
  it("never sends Sales Partner when saving", () => {
    const d = fill(completeDraft(), [["salesPartnerCode", "EMP-8"]]);
    expect(toPayload(d)).not.toHaveProperty("salesPartnerCode");
  });
});

describe("dependent dropdowns reset what was chosen under them", () => {
  it("Sales Organization clears office, channel, plant and both groups", () => {
    const d = completeDraft();
    const next = setField(d, "salesOrgCode", "2000");
    for (const k of [
      "salesOfficeCode",
      "distributionChannelCode",
      "deliveringPlantCode",
      "customerGroup1Code",
      "customerGroup2Code",
    ])
      expect(next.values[k], k).toBe("");
    expect(next.values.customerGroupCode).toBe("74");
    expect(next.values.paymentTermsCode).toBe("0003");
  });

  it("Distribution Channel clears the groups; Grp 1 clears Grp 2", () => {
    const d = completeDraft();
    const ch = setField(d, "distributionChannelCode", "10");
    expect(ch.values.customerGroup1Code).toBe("");
    expect(ch.values.customerGroup2Code).toBe("");
    const g1 = setField(d, "customerGroup1Code", "GTS");
    expect(g1.values.customerGroup2Code).toBe("SSS"); // same value: nothing cleared
  });

  it("Region clears Province → Barangay → Postal Code and the address follows", () => {
    const d = completeDraft();
    expect(generatedAddress(d)).toBe(
      "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
    );
    expect(d.values.customerAddress).toBe(
      "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
    );
    const next = setField(d, "regionCode", "0100000000", "Region I");
    for (const k of [
      "provinceCode",
      "municipalityCode",
      "barangayCode",
      "postalCode",
    ])
      expect(next.values[k], k).toBe("");
    expect(next.values.customerAddress).toBe("12 Gorordo Ave");
  });

  it("SP-0220 Customer Address is not sent; the server builds it from Street 1 and the location", () => {
    const d = setField(completeDraft(), "street1", "Banilad Rd");
    expect(d.values.customerAddress).toContain("Banilad Rd");
    expect(toPayload(d)).not.toHaveProperty("customerAddress");
    const legacy = setField(d, "customerAddress", "Near the chapel");
    expect(toPayload(legacy)).not.toHaveProperty("customerAddress");
  });

  it("leaving channel 40 clears the ADP block", () => {
    let d = fill(emptyDraft(), [
      ["salesOrgCode", "1000"],
      ["distributionChannelCode", "40"],
      ["distributorCode", "D001"],
    ]);
    expect(d.values.distributorCode).toBe("D001");
    d = setField(d, "distributionChannelCode", "30");
    for (const k of ADP_KEYS) expect(d.values[k]).toBe("");
    expect(toPayload(d, { adp: false })).not.toHaveProperty("distributorCode");
  });
});

describe("conditional required (SPEC rules 5/6)", () => {
  it("SP-0263 shows asterisks and accessible requirements throughout enrollment without browser draft blockers", () => {
    const d = setShipTo(completeDraft(), 0, "sameAsCustomer", false);
    const html = form(d);
    expect(html).toContain("Only names are required");
    for (const f of FIELDS.filter((f) => !f.hidden && !f.adp)) {
      const path = f.shipTo ? `shipTos[0].${f.key}` : f.key;
      const id = `cm-${path.replace(/[^a-zA-Z0-9]/g, "-")}${f.kind === "coordinates" ? "-lat" : ""}`;
      const label = html.match(
        new RegExp(`<label[^>]*for="${id}"[^>]*>(.*?)</label>`),
      )?.[1];
      const control = html.match(
        new RegExp(`<(?:input|select)[^>]*id="${id}"[^>]*>`),
      )?.[0];
      expect(label, path).toBeDefined();
      expect(label?.includes('title="Required"'), path).toBe(f.required);
      if (f.key === "salesPartnerCode") continue; // Automatically assigned, not an editable control.
      expect(control, path).toBeDefined();
      expect(control?.includes('aria-required="true"'), path).toBe(f.required);
      expect(control, path).not.toMatch(/\srequired(?:=""|(?=[ >]))/);
    }
    for (const key of [
      "firstName",
      "middleName",
      "lastName",
      "street1",
      "postalCode",
    ])
      expect(
        html.match(
          new RegExp(`<label[^>]*for="cm-${key}"[^>]*>(.*?)</label>`),
        )?.[1],
      ).not.toContain('title="Required"');
  });

  it("SP-0262 address, payment and delivery labels match current completion checks", () => {
    const d = setShipTo(completeDraft(), 0, "sameAsCustomer", false);
    const html = form(d);
    const marks = requiredMarks(index, d);
    const fields = FIELDS.filter((f) =>
      [
        "Customer Location",
        "Payment Arrangement",
        "Delivery Arrangement",
      ].includes(f.section),
    );
    for (const f of fields) {
      const path = f.shipTo ? `shipTos[0].${f.key}` : f.key;
      const id = `cm-${path.replace(/[^a-zA-Z0-9]/g, "-")}${f.kind === "coordinates" ? "-lat" : ""}`;
      const label = html.match(
        new RegExp(`<label[^>]*for="${id}"[^>]*>(.*?)</label>`),
      )?.[1];
      expect(label, path).toBeDefined();
      expect(label?.includes('title="Required"'), path).toBe(f.required);
      expect(marks[f.key], path).toBe(f.required);
      const blank = f.shipTo
        ? setShipTo(d, 0, f.key as keyof Draft["shipTos"][number], "")
        : f.kind === "coordinates"
          ? { ...d, latitude: "", longitude: "" }
          : setField(d, f.key, "");
      expect(
        checkDraft(index, blank, "complete")[path]?.includes("is required.") ??
          false,
        path,
      ).toBe(f.required);
    }
    expect(SHIP_TO_FIELDS.filter((f) => !f.required).map((f) => f.key)).toEqual(
      SHIP_TO_FIELDS.map((f) => f.key),
    );
    expect(marks.street1).toBe(false);
    expect(marks.postalCode).toBe(false);
    expect(marks.creditLimit).toBe(false);
    // Saving an unfinished customer stays separate from completing it for approval.
    expect(
      checkDraft(
        index,
        setField(emptyDraft(), "customerName", "Sample Store"),
        "pending",
      ),
    ).toEqual({});
  });

  it("marks follow the chain", () => {
    const base = fill(emptyDraft(), [["salesOrgCode", "1000"]]);
    const gt = requiredMarks(
      index,
      setField(base, "distributionChannelCode", "30"),
    );
    expect(gt.customerGroup1Code).toBe(false);
    expect(gt.customerGroup2Code).toBe(false);
    expect(gt.distributorCode).toBe(false);
    const sv = requiredMarks(
      index,
      setField(base, "distributionChannelCode", "50"),
    );
    expect(sv.customerGroup1Code).toBe(false);
    expect(sv.customerGroup2Code).toBe(false);
    const dt = requiredMarks(
      index,
      setField(base, "distributionChannelCode", "40"),
    );
    for (const k of ADP_KEYS) expect(dt[k], k).toBe(false);
    const fs = requiredMarks(
      index,
      fill(emptyDraft(), [
        ["salesOrgCode", "2000"],
        ["distributionChannelCode", "20"],
        ["customerGroup1Code", "FSR"],
      ]),
    );
    expect(fs.customerGroup1Code).toBe(false);
    expect(fs.customerGroup2Code).toBe(false);
    // Optional sheet fields never carry a marker.
    expect(gt.tradeName).toBe(false);
    expect(gt.creditLimit).toBe(false);
  });

  it("the browser check asks for Grp 2 only where the chain has it", () => {
    const d = completeDraft();
    expect(checkDraft(index, d, "complete")).toEqual({});
    const noG2 = setField(d, "customerGroup2Code", "");
    expect(checkDraft(index, noG2, "complete")).toEqual({});
    const services = fill(d, [["distributionChannelCode", "50"]]);
    const errs = checkDraft(index, services, "complete");
    expect(errs.customerGroup1Code).toBeUndefined();
    expect(errs.customerGroup2Code).toBeUndefined();
    const dt = fill(d, [
      ["distributionChannelCode", "40"],
      ["customerGroup1Code", "DTD"],
      ["customerGroup2Code", "DTS"],
    ]);
    expect(checkDraft(index, dt, "complete").distributorCode).toBeUndefined();
    // A bad customer mobile is reported once, not again on the "same as customer" ship-to.
    const bad = checkDraft(index, setField(d, "mobileNo", "12345"), "draft");
    expect(Object.keys(bad)).toEqual(["mobileNo"]);
    // Drafts only need Customer Name.
    expect(
      checkDraft(index, fill(emptyDraft(), [["customerName", "X"]]), "draft"),
    ).toEqual({});
  });
});

describe("ship-to list", () => {
  it("adds and removes entries but keeps at least one", () => {
    const d = completeDraft();
    expect(d.shipTos).toHaveLength(1);
    expect(removeShipTo(d, 0).shipTos).toHaveLength(1);
    const two = addShipTo(d);
    expect(two.shipTos).toHaveLength(2);
    expect(two.shipTos[1]!.sameAsCustomer).toBe(false);
    const html = form(two);
    expect(html).toContain("Ship-to 2");
    expect(html).toContain('aria-label="Remove ship-to 2"');
    const one = removeShipTo(two, 0);
    expect(one.shipTos).toHaveLength(1);
    expect(one.shipTos[0]!.sameAsCustomer).toBe(false);
    expect(form(one)).not.toContain("Remove ship-to");
  });

  it("'same as customer' copies name, address, mobile and email", () => {
    const d = completeDraft();
    const [first] = toPayload(d).shipTos as Record<string, unknown>[];
    expect(first).toEqual({
      sameAsCustomer: true,
      shipToParty: "Aling Rosa Store",
      shipToAddress: "12 Gorordo Ave, Apas, City of Cebu, Cebu 6000",
      contactPerson: "Rosa",
      mobileNo: "09171234567",
      email: null,
    });
    const own = setShipTo(
      setShipTo(d, 0, "sameAsCustomer", false),
      0,
      "shipToParty",
      "Warehouse",
    );
    expect(
      (toPayload(own).shipTos as Record<string, unknown>[])[0]!.shipToParty,
    ).toBe("Warehouse");
  });
});

describe("approval errors land next to the field", () => {
  const serverError = {
    code: "validation_failed",
    message: "Terms of payment is required.",
    details: {
      errors: [
        {
          code: "required",
          field: "paymentTermsCode",
          label: "Terms of payment",
          section: "Payment Arrangement",
          message: "Terms of payment is required.",
        },
        {
          code: "invalid_mobile",
          field: "shipTos[0].mobileNo",
          index: 0,
          label: "Mobile No.",
          section: "Delivery Arrangement",
          message:
            "Mobile No. must be a Philippine mobile number: 09XXXXXXXXX or +639XXXXXXXXX.",
        },
      ],
    },
  };

  it("maps details.errors by field", () => {
    const { fields, message } = fieldErrorsFrom(serverError);
    expect(fields).toEqual({
      paymentTermsCode: "Terms of payment is required.",
      "shipTos[0].mobileNo":
        "Mobile No. must be a Philippine mobile number: 09XXXXXXXXX or +639XXXXXXXXX.",
    });
    expect(message).toBe("2 fields need attention. Each one is marked below.");
    expect(fieldErrorsFrom({ message: "Not found." })).toEqual({
      fields: {},
      message: "Not found.",
    });
  });

  it("renders each message inside its field, and approve only for approvers", () => {
    const d = completeDraft();
    const { fields } = fieldErrorsFrom(serverError);
    const customer = {
      id: "o1",
      code: "SP000123",
      status: "prospect",
      completeness: "draft",
      shipTos: [],
    } as unknown as Customer;
    const view = (canApprove: boolean, canEdit = true) =>
      renderToStaticMarkup(
        <CustomerEditorView
          customer={customer}
          draft={d}
          onChange={() => undefined}
          index={index}
          geo={GEO}
          errors={fields}
          message={{ tone: "error", text: "2 fields need attention" }}
          readOnly={!canEdit}
          busy={false}
          canEdit={canEdit}
          canApprove={canApprove}
        />,
      );
    const html = view(true);
    const block = html.slice(
      html.indexOf('data-field="paymentTermsCode"'),
      html.indexOf('data-field="creditLimit"'),
    );
    expect(block).toContain('role="alert"');
    expect(block).toContain("Terms of payment is required.");
    expect(block).toContain('aria-invalid="true"');
    const ship = html.slice(html.indexOf('data-ship-to="0"'));
    expect(ship).toContain("must be a Philippine mobile number");
    expect(html).toContain(">Approve<");
    expect(html).not.toContain(">Deactivate<");
    expect(view(false)).not.toContain(">Approve<");
    // Read-only role: no save/approve/deactivate, every input disabled.
    const ro = view(false, false);
    expect(ro).not.toContain(">Save<");
    expect(ro).not.toContain(">Deactivate<");
    expect(ro).toContain("Read only");
    customer.status = "active";
    customer.enrolmentStatus = "approved";
    expect(view(true)).toContain(">Deactivate<");
  });

  it("a field Add customer (active, provisional code) waits for approval like a prospect", () => {
    const field = {
      id: "o2",
      code: "PROV-000001",
      status: "active",
      enrolmentStatus: "provisional",
      completeness: "draft",
      shipTos: [],
    } as unknown as Customer;
    expect(awaitsApproval(field)).toBe(true);
    expect(awaitsApproval({ ...field, approvalRequested: false })).toBe(false);
    expect(statusLabel({ ...field, approvalRequested: false })).toBe("Draft");
    expect(statusTone({ ...field, approvalRequested: false })).toBe("wait");
    expect(
      awaitsApproval({
        ...field,
        approvalRequested: true,
        completeness: "draft",
      } as Customer),
    ).toBe(true);
    expect(awaitsApproval({ status: "prospect", enrolmentStatus: null })).toBe(
      true,
    );
    expect(
      awaitsApproval({ status: "active", enrolmentStatus: "approved" }),
    ).toBe(false);
    expect(
      awaitsApproval({ status: "inactive", enrolmentStatus: "provisional" }),
    ).toBe(false);
    const html = renderToStaticMarkup(
      <CustomerEditorView
        customer={field}
        draft={completeDraft()}
        onChange={() => undefined}
        index={index}
        geo={GEO}
        errors={{}}
        message={null}
        readOnly={false}
        busy={false}
        canEdit
        canApprove
      />,
    );
    expect(html).toContain(">Approve<");
    // SP-0176: a provisional prospect never shows the green Active badge.
    expect(html).toContain(">Waiting for approval<");
    expect(html).not.toContain(">Active<");
    expect(html).toContain("Provisional code");
    // SP-0184: no intermediate Admin completion step; the CDM verifies the agent's profile.
    expect(html).toContain('data-testid="customer-review-note"');
    expect(html).toContain(
      "Review customer details before approving or rejecting",
    );
    expect(html).not.toContain("The CDM reviews");
    expect(html).not.toContain("The salesman fills in only what he knows");
    expect(statusLabel(field)).toBe("Waiting for approval");
    expect(statusLabel({ status: "active", enrolmentStatus: "approved" })).toBe(
      "Active",
    );
    // Approvers may also reject a field capture (the retired New store approvals' Reject).
    const withReject = renderToStaticMarkup(
      <CustomerEditorView
        customer={field}
        draft={completeDraft()}
        onChange={() => undefined}
        index={index}
        geo={GEO}
        errors={{}}
        message={null}
        readOnly
        busy={false}
        canEdit={false}
        canApprove
        onReject={() => undefined}
      />,
    );
    expect(withReject).toContain(">Reject<");
    expect(withReject).toContain('data-testid="customer-review-note"');
    const prospect = { ...field, status: "prospect", enrolmentStatus: null };
    expect(
      renderToStaticMarkup(
        <CustomerEditorView
          customer={prospect as unknown as Customer}
          draft={completeDraft()}
          onChange={() => undefined}
          index={index}
          geo={GEO}
          errors={{}}
          message={null}
          readOnly
          busy={false}
          canEdit={false}
          canApprove
          onReject={() => undefined}
        />,
      ),
    ).toContain(">Reject<");
    // Loosened (jc): your own proposal can be approved or rejected by you.
    const own = renderToStaticMarkup(
      <CustomerEditorView
        customer={{ ...field, proposedByProfileId: "me" } as Customer}
        draft={completeDraft()}
        onChange={() => undefined}
        index={index}
        geo={GEO}
        errors={{}}
        message={null}
        readOnly={false}
        busy={false}
        canEdit
        canApprove
        myProfileId="me"
        onReject={() => undefined}
      />,
    );
    expect(own).not.toMatch(
      /<button type="button"[^>]*disabled=""[^>]*>Approve</,
    );
    expect(own).not.toMatch(
      /<button type="button"[^>]*disabled=""[^>]*>Reject</,
    );
    expect(own).not.toContain(
      "Another approver must decide your own proposal.",
    );
    const other = renderToStaticMarkup(
      <CustomerEditorView
        customer={{ ...field, proposedByProfileId: "someone" } as Customer}
        draft={completeDraft()}
        onChange={() => undefined}
        index={index}
        geo={GEO}
        errors={{}}
        message={null}
        readOnly={false}
        busy={false}
        canEdit
        canApprove
        myProfileId="me"
      />,
    );
    expect(other).not.toMatch(/disabled=""[^>]*>Approve</);
    expect(other).not.toContain("Another approver must decide");
  });
});

describe("WEB-047 Add customer checks for duplicates", () => {
  const cand = {
    kind: "outlet" as const,
    id: "x1",
    code: "SMP-C9",
    name: "Sample Mercado Sari-sari 9",
    address: "Colon, Cebu",
    latitude: 10.3,
    longitude: 123.9,
    distanceMeters: 40,
    reasons: ["name"],
    score: 0.9,
  } as never;
  const view = (duplicates: never[], ack = false) =>
    renderToStaticMarkup(
      <CustomerEditorView
        customer={null}
        draft={emptyDraft()}
        onChange={() => undefined}
        index={index}
        geo={GEO}
        errors={{}}
        message={null}
        readOnly={false}
        busy={false}
        canEdit
        canApprove={false}
        duplicates={duplicates}
        duplicatesAcknowledged={ack}
        onAcknowledgeDuplicates={() => undefined}
      />,
    );
  it("shows the possible matches and holds Create until 'It's a different store'", () => {
    const html = view([cand]);
    expect(html).toContain("This might already be in the list");
    expect(html).toContain("Sample Mercado Sari-sari 9");
    expect(html).toContain("different store");
    // WEB-161: the Add customer form saves with "Save" like every other form.
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""[^>]*>Save</);
    expect(html).not.toContain("Create customer");
    expect(view([cand], true)).not.toMatch(
      /<button type="submit"[^>]*disabled=""[^>]*>Save</,
    );
    expect(view([])).not.toContain("This might already be in the list");
  });
  it("asks the shared duplicate check with name, phone and pin", () => {
    expect(duplicateQuery("Mercado", "09171234567", 10.3, 123.9)).toEqual({
      name: "Mercado",
      phone: "09171234567",
      latitude: 10.3,
      longitude: 123.9,
      placeId: null,
    });
  });
});

describe("WEB-040 status chips show their counts", () => {
  it("All/Prospect/Active/Inactive carry the count for the current search", () => {
    const html = renderToStaticMarkup(
      <CustomerListView
        index={index}
        rows={[]}
        total={4}
        page={1}
        q="sample"
        status="prospect"
        filters={{}}
        statusCounts={{ all: 309, prospect: 4, active: 305, inactive: 0 }}
        canAdd={false}
        onSearch={() => undefined}
        onPage={() => undefined}
        onAdd={() => undefined}
        onStatus={() => undefined}
        onFilter={() => undefined}
        customerHref={(r) => `/c/${r.id}`}
      />,
    );
    expect(html).not.toContain('aria-label="Filter"');
    expect(html).not.toContain("Prospect 4");
    expect(html).not.toContain("Active 305");
    expect(html).not.toContain("Inactive 0");
  });
});

describe("SP-0300 lifecycle labels", () => {
  it("never equates rejection with inactivity and recognizes location drafts", () => {
    expect(
      statusLabel({ status: "inactive", enrolmentStatus: "rejected" }),
    ).toBe("Not Approved");
    expect(
      statusLabel({ status: "inactive", enrolmentStatus: "approved" }),
    ).toBe("Inactive");
    expect(statusLabel({ status: "active", enrolmentStatus: "approved" })).toBe(
      "Active",
    );
    const noLocation = {
      status: "active" as const,
      enrolmentStatus: "provisional",
      approvalRequested: true,
      customerState: "draft",
    };
    expect(statusLabel(noLocation)).toBe("Draft");
    expect(awaitsApproval(noLocation)).toBe(false);
    expect(awaitsApproval({ ...noLocation, customerState: "prospect" })).toBe(
      true,
    );
  });
});

describe("WEB-059 New customers heading follows the role", () => {
  it("only an approver is told to approve", () => {
    expect(newTabHeading(true, true)).toBe("Prospects to complete and approve");
    expect(newTabHeading(false, true)).not.toMatch(/and approve/);
    expect(newTabHeading(false, false)).not.toMatch(/complete and approve/);
  });
});

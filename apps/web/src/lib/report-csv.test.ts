import { afterEach, describe, expect, it, vi } from "vitest";
import { splitCsv } from "./csv";
import { downloadReportCsv, reportCsv, type ReportColumn } from "./report-csv";

type SampleRow = { name: string; code: string; amount: number; note?: string };
const columns: ReportColumn<SampleRow>[] = [
  { label: "Name", text: (row) => row.name },
  { label: "Employee ID", text: (row) => row.code },
  { label: "Amount", text: (row) => row.amount },
  { label: "Note", text: (row) => row.note },
];

// Excel consumes the delimiter directive; ordinary CSV readers skip that first line.
const cells = (text: string) => splitCsv(text.slice(text.indexOf("\r\n") + 2));
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("SP-0398 office report CSV", () => {
  it("declares comma separation independently of the spreadsheet's regional setting", () => {
    const csv = reportCsv(columns, [
      {
        name: 'Peña, "Ana"',
        code: "0007",
        amount: 1234.5,
        note: "Cebu\r\nOffice\rSecond line\nEnd",
      },
      { name: "José ₱", code: "0008", amount: 0 },
      { name: "Adjustment", code: "0009", amount: -12.5 },
    ]);
    expect(csv.startsWith("\uFEFFsep=,\r\n")).toBe(true);
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(cells(csv)).toEqual([
      ["Name", "Employee ID", "Amount", "Note"],
      ['Peña, "Ana"', "0007", "1234.5", "Cebu\r\nOffice\rSecond line\nEnd"],
      ["José ₱", "0008", "0", ""],
      ["Adjustment", "0009", "-12.5", ""],
    ]);
  });

  it("keeps empty reports headed, blank cells aligned and formula-looking values literal", () => {
    expect(cells(reportCsv(columns, []))).toEqual([
      ["Name", "Employee ID", "Amount", "Note"],
    ]);
    for (const name of [
      "=1+1",
      "+639123456789",
      "-2+3",
      "@SUM(A1)",
      "\u0000\t =1+1",
    ]) {
      expect(
        cells(reportCsv(columns, [{ name, code: "001", amount: 0 }]))[1],
      ).toEqual([`'${name}`, "001", "0", ""]);
    }
  });

  it("downloads actual UTF-8 CSV bytes with the correct name and separate columns", async () => {
    let blob: Blob | undefined;
    const link = { href: "", download: "", click: vi.fn() };
    vi.spyOn(URL, "createObjectURL").mockImplementation((value) => {
      blob = value as Blob;
      return "blob:report";
    });
    const revoke = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => undefined);
    vi.stubGlobal("document", { createElement: () => link });
    downloadReportCsv("people.csv", columns, [
      { name: "Ana", code: "0001", amount: 12 },
    ]);
    expect(link.download).toBe("people.csv");
    expect(link.click).toHaveBeenCalledOnce();
    expect(revoke).toHaveBeenCalledWith("blob:report");
    expect(blob?.type).toBe("text/csv;charset=utf-8");
    expect([...new Uint8Array(await blob!.arrayBuffer()).slice(0, 3)]).toEqual([
      239, 187, 191,
    ]);
    expect(cells(await blob!.text())).toEqual([
      ["Name", "Employee ID", "Amount", "Note"],
      ["Ana", "0001", "12", ""],
    ]);
  });
});

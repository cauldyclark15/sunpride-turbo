import { downloadCsv } from "./import-csv-export";

export type ReportColumn<T> = {
  label: string;
  text: (row: T) => string | number | null | undefined;
};

/** Office reports declare the delimiter so Excel does not use the computer's regional separator. */
export function reportCsv<T>(columns: ReportColumn<T>[], rows: T[]): string {
  const cell = (value: unknown) => {
    const text = value == null ? "" : String(value);
    const leading = Array.from(text)
      .filter((character) => character.charCodeAt(0) > 31)
      .join("")
      .trimStart();
    const safe =
      typeof value !== "number" &&
      (/^[=+@-]/.test(leading) || /^[\t\r\n]/.test(text))
        ? `'${text}`
        : text;
    return `"${safe.replaceAll('"', '""')}"`;
  };
  return (
    "\uFEFFsep=,\r\n" +
    [
      columns.map((column) => cell(column.label)).join(","),
      ...rows.map((row) =>
        columns.map((column) => cell(column.text(row))).join(","),
      ),
    ].join("\r\n") +
    "\r\n"
  );
}

export function downloadReportCsv<T>(
  name: string,
  columns: ReportColumn<T>[],
  rows: T[],
) {
  downloadCsv(name, reportCsv(columns, rows));
}

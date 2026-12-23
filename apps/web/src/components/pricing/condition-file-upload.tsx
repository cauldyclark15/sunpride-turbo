"use client";

import { Button } from "@heroui/react";
import { useRef, useState } from "react";
import {
  CONDITION_TEMPLATE,
  CONDITION_EXAMPLES,
  CONDITION_FILE_LIMIT,
} from "@sunpride/import-templates/price-conditions";
import { apiFetch, mutate, ApiError } from "../../lib/api";
import { RecordTable, fact } from "../list-page/record-table";
import { downloadCsv } from "../../lib/import-csv-export";

export type ConditionUploadReport = {
  ok: boolean;
  total: number;
  imported: number;
  fileErrors: { rowNumber: number; message: string }[];
  rows: {
    rowNumber: number;
    materialCode: string;
    status: string;
    message: string;
  }[];
};

export function ConditionUploadRows({
  report,
}: {
  report: ConditionUploadReport;
}) {
  return (
    <div className="grid gap-3" aria-label="Price file results">
      <p role="status">
        {report.imported
          ? `${report.imported} prices uploaded (or already uploaded from this file). Earlier prices and orders are kept.`
          : report.ok
            ? `${report.total} rows checked. Ready to upload; nothing has been saved yet.`
            : "Nothing was uploaded. Correct the marked rows, choose the corrected file and check again."}
      </p>
      {report.fileErrors.map((e, i) => (
        <p role="alert" key={i}>
          Row {e.rowNumber}: {e.message}
        </p>
      ))}
      <RecordTable<ConditionUploadReport["rows"][number]>
        id="price-upload"
        noun={{ one: "row", many: "rows" }}
        rows={report.rows}
        rowKey={(r) => String(r.rowNumber)}
        scope={JSON.stringify(report)}
        load={async () => report.rows}
        columns={[
          {
            ...fact<ConditionUploadReport["rows"][number]>(
              "row",
              "Row",
              (r) => String(r.rowNumber),
              (r) => r.rowNumber,
            ),
            primary: true,
          },
          fact("code", "Material", (r) => r.materialCode),
          fact("status", "Status", (r) =>
            report.imported
              ? "Uploaded"
              : r.status === "fix"
                ? "Please fix"
                : "Ready to upload",
          ),
          fact("next", "Next step", (r) =>
            r.status === "fix"
              ? r.message
              : report.imported
                ? "Review prices"
                : "Upload checked prices",
          ),
        ]}
        filters={[
          {
            key: "status",
            label: "Status",
            value: (r) =>
              report.imported
                ? "Uploaded"
                : r.status === "fix"
                  ? "Please fix"
                  : "Ready to upload",
          },
        ]}
      />
    </div>
  );
}

export function ConditionFileUpload() {
  const [file, setFile] = useState<{ name: string; csv: string } | null>(null);
  const [report, setReport] = useState<ConditionUploadReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const epoch = useRef(0);
  const inFlight = useRef(false);
  async function choose(selected?: File) {
    const generation = ++epoch.current;
    setFile(null);
    setReport(null);
    setError("");
    if (!selected) return;
    try {
      if (!/\.csv$/i.test(selected.name))
        throw new Error(
          "Choose a CSV file. In Excel, use Save as > CSV UTF-8 first.",
        );
      if (selected.size > CONDITION_FILE_LIMIT)
        throw new Error("Use a file with up to 100 prices and 256 KB.");
      const csv = await selected.text();
      if (generation === epoch.current) setFile({ name: selected.name, csv });
    } catch (e) {
      if (generation === epoch.current)
        setError(
          e instanceof Error
            ? "userMessage" in e
              ? String(e.userMessage)
              : e.message
            : "The file could not be read.",
        );
    }
  }
  async function send(commit: boolean) {
    if (!file || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    const generation = epoch.current;
    try {
      const path = `/api/v1/pricing/conditions/${commit ? "upload" : "upload-preview"}`;
      const result = commit
        ? await mutate<ConditionUploadReport>(
            path,
            { csv: file.csv },
            { invalidate: [["pricing"]] },
          )
        : await apiFetch<ConditionUploadReport>(path, {
            body: { csv: file.csv },
          });
      if (generation === epoch.current) setReport(result);
    } catch (e) {
      if (generation === epoch.current) {
        setError(
          e instanceof Error
            ? e.message
            : "The file could not be checked. Try again.",
        );
        const detail =
          e instanceof ApiError
            ? (e.details as { report?: ConditionUploadReport } | undefined)
            : undefined;
        // A commit is rechecked, so show new errors if a price changed after preview.
        setReport(detail?.report ?? null);
      }
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }
  return (
    <section
      className="grid gap-3 rounded-xl border border-border p-4"
      aria-label="Upload price conditions"
    >
      <h3 className="font-semibold">Upload price conditions</h3>
      <p>
        Load products first in Imports &gt; Products, then your price lists in
        Imports &gt; Prices. This file supports Customer, Pricelist, Material
        and Plant prices, with inclusive or exclusive VAT and separate dates on
        each row.
      </p>
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          onPress={() =>
            downloadCsv("price-conditions.csv", CONDITION_TEMPLATE)
          }
        >
          Download price conditions template
        </Button>
        <Button
          variant="outline"
          onPress={() =>
            downloadCsv("price-conditions-examples.csv", CONDITION_EXAMPLES)
          }
        >
          Download example rows
        </Button>
        <a
          className="underline self-center"
          href="/docs/sunpride-products-and-prices.pdf"
          target="_blank"
          rel="noopener"
        >
          Products and prices guide (PDF)
        </a>
      </div>
      <p className="text-sm text-muted">
        CSV UTF-8 · 1–100 rows · Price in pesos (12.50 means ₱12.50, not
        centavos). Keep codes as text, including leading zeros. Dates use
        YYYY-MM-DD, at the start of the day in the Philippines; the end date is
        not included. Blank end date means no end date. Examples are made-up
        data: replace their codes with your own.
      </p>
      <p className="text-sm text-muted">
        Use level customer, price_list, material or plant. Fill only that
        level&rsquo;s customer, price list or plant code; leave all three empty
        for material. Use VAT basis inclusive or exclusive, and source office or
        sample. A matching existing price period is not overwritten: use Replace
        / end-date in Maintained prices.
      </p>
      <label className="grid gap-2">
        Price conditions CSV
        <input
          type="file"
          accept=".csv,text/csv"
          disabled={busy}
          onChange={(e) => void choose(e.target.files?.[0])}
        />
      </label>
      {file ? <p>{file.name}</p> : null}
      <div className="flex flex-wrap gap-3">
        <Button
          variant="outline"
          isDisabled={!file || busy}
          onPress={() => void send(false)}
        >
          Check file
        </Button>
        <Button
          isDisabled={busy || !report?.ok || !!report.imported}
          onPress={() => void send(true)}
        >
          Upload checked prices
        </Button>
      </div>
      <p className="text-sm text-muted">
        Check file does not save anything. Upload checks every row again. If any
        row needs fixing, nothing is uploaded.
      </p>
      {error ? <p role="alert">{error}</p> : null}
      {report ? <ConditionUploadRows report={report} /> : null}
    </section>
  );
}

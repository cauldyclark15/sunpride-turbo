"use client";
import { formatStatus } from "../../lib/format";
import Link from "next/link";
import { ActionForm, Field, Panel, fieldClass, value } from "./kit";
import { SetupRecords } from "../list-page/setup-records";
export type PartnerVanData = {
  ready: boolean;
  message: string;
  stockOwnership: string;
  vans: { id: string; name: string }[];
  arrangements: {
    id: string;
    name: string;
    reference: string;
    source: string;
    code?: string;
    effective_from?: string;
    effective_to?: string | null;
  }[];
  operators: { id: string; name: string }[];
  vehicleOptions: { id: string; name: string; code: string }[];
  trips: {
    id: string;
    trip_number: string;
    service_date: string;
    status: string;
  }[];
  tripsTruncated: boolean;
};
export function VanArrangement({
  data,
  office,
  command,
  reload,
}: {
  data: PartnerVanData;
  office: boolean;
  command: (action: string, body: Record<string, unknown>) => Promise<unknown>;
  reload?: (signal: AbortSignal) => Promise<PartnerVanData>;
}) {
  const read = (signal: AbortSignal) => {
    if (!reload) throw new Error("Refresh this view before downloading.");
    return reload(signal);
  };
  return (
    <Panel title="Distributor van load and settlement" detail={data.message}>
      <p className="text-sm font-medium">
        {data.ready
          ? "Configured for the existing Van/Store app"
          : "Configuration needs attention"}
      </p>
      <p className="text-sm text-muted">
        {data.stockOwnership}. This is our configurable consignment
        recommendation, not a statement of Sunpride's existing commercial terms.
      </p>
      <SetupRecords
        id="partner-van-arrangements"
        noun="Van arrangements"
        rows={data.arrangements}
        rowKey={(a) => a.id}
        load={async (signal) => (await read(signal)).arrangements}
        facts={[
          ["Vehicle", (a) => a.name],
          ["Code", (a) => a.code],
          ["Reference", (a) => a.reference],
          [
            "Source",
            (a) =>
              a.source === "sample"
                ? "Sample arrangement"
                : formatStatus(a.source),
            true,
          ],
          ["Effective", (a) => a.effective_from, "date"],
          ["Ends", (a) => a.effective_to, "date"],
          ["Next step", () => "Review van arrangement"],
        ]}
      />
      <h3 className="text-sm font-medium">Dedicated operators</h3>
      <SetupRecords
        id="partner-van-operators"
        noun="Van operators"
        rows={data.operators}
        rowKey={(p) => p.id}
        load={async (signal) => (await read(signal)).operators}
        facts={[
          ["Name", (p) => p.name],
          ["Role", () => "Sales", true],
          ["Status", () => "Active", true],
          ["App", () => "Van/Store"],
          ["Next step", () => "Review dedicated van operator"],
        ]}
      />
      {office ? (
        <>
          <ActionForm
            title="Configure an existing company vehicle"
            detail="Company stock, return rules and independent office settlement approvals remain unchanged. Use a separate van login, not the portal login."
            submitLabel="Save consignment arrangement"
            onSubmit={(f) =>
              command("van-arrangements/save", {
                vehicleId: value(f, "vehicleId"),
                reference: value(f, "reference"),
                stockOwner: "sunpride",
                ...(value(f, "replacesId")
                  ? { replacesId: value(f, "replacesId") }
                  : {}),
                ...(value(f, "until")
                  ? {
                      effectiveTo: new Date(
                        value(f, "until") + "+08:00",
                      ).toISOString(),
                    }
                  : {}),
              })
            }
          >
            <Field label="Company vehicle">
              <select name="vehicleId" className={fieldClass} required>
                <option value="">
                  Choose a vehicle in this supervising area
                </option>
                {data.vehicleOptions.map((v) => (
                  <option value={v.id} key={v.id}>
                    {v.code} · {v.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Arrangement or sample reference">
              <input
                name="reference"
                className={fieldClass}
                required
                maxLength={300}
              />
            </Field>
            <Field label="Replace an earlier arrangement (optional)">
              <select name="replacesId" className={fieldClass}>
                <option value="">New arrangement</option>
                {data.arrangements.map((a) => (
                  <option value={a.id} key={a.id}>
                    {a.name} · {a.reference}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Ends at (Manila, optional)">
              <input
                type="datetime-local"
                name="until"
                className={fieldClass}
              />
            </Field>
          </ActionForm>
          <Link href="/van-trips" className="text-sm underline">
            Plan the trip, approve the load and review the shared settlement
          </Link>
        </>
      ) : null}
      <div className="grid gap-2">
        <h3 className="text-sm font-medium">Partner-arranged trips</h3>
        <SetupRecords
          id="partner-van-trips"
          noun="Partner trips"
          rows={data.trips}
          rowKey={(t) => t.id}
          load={async (signal) => {
            const fresh = await read(signal);
            if (fresh.tripsTruncated)
              throw new Error(
                "This view is incomplete. Refresh before downloading.",
              );
            return fresh.trips;
          }}
          facts={[
            ["Trip", (t) => t.trip_number],
            ["Service date", (t) => t.service_date, "date"],
            ["Status", (t) => formatStatus(t.status), true],
            ["Next step", () => "Review partner trip"],
          ]}
        />
      </div>
    </Panel>
  );
}

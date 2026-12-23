"use client";
import { useState } from "react";
import { SetupRecords } from "../list-page/setup-records";
import { readPartner } from "./table-columns";
import type { Command, Partner, Policy } from "./types";
import {
  ActionForm,
  Field,
  fieldClass,
  fileInput,
  manilaToday,
  number,
  Panel,
  State,
  usePartnerQuery,
  value,
  when,
  words,
} from "./kit";

type SetupData = {
  distributor: Partner;
  master: {
    version: number;
    source: string;
    source_key: string;
    received_at: string;
    payload: Record<string, unknown>;
  } | null;
  policy: { version: number; settings: Policy } | null;
  users: {
    id: string;
    name: string;
    email: string;
    grants: string[];
    effective_from?: string;
    effective_to: string | null;
  }[];
  usersTruncated: boolean;
  audits?: {
    id: string;
    audit_date: string;
    infrastructure_score: number;
    manpower_score: number;
    findings: string;
    created_at: string;
    audited_by_name: string | null;
  }[];
  auditsTruncated?: boolean;
};
const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
/** WEB-145: what one SAP statement import did, row by row, in plain words. */
export function importSummary(result: Record<string, unknown>) {
  const applied = (result.applied ?? {}) as Record<string, number>;
  const unchanged = (result.unchanged ?? {}) as Record<string, number>;
  const rejected = Number(result.rejected ?? 0);
  const ar = Number(applied.arItems ?? 0),
    mv = Number(applied.movements ?? 0),
    same = Number(unchanged.arItems ?? 0) + Number(unchanged.movements ?? 0);
  return `Imported. Accepted ${plural(ar, "open item", "open items")} and ${plural(mv, "primary movement", "primary movements")}; ${plural(same, "row was", "rows were")} already up to date; ${plural(rejected, "row", "rows")} rejected.`;
}
const GRANTS = [
  "read",
  "order",
  "stock",
  "secondary",
  "claim",
  "finance",
  "documents",
  "dsr",
  "settlement",
];
const POLICY_FIELDS = [
  ["doiWindowDays", "Offtake window (days)"],
  ["stockFreshDays", "Declaration freshness (days)"],
  ["nearExpiryDays", "Near-expiry band (days)"],
  ["understockDays", "Understock threshold (days)"],
  ["overstockDays", "Overstock threshold (days)"],
  ["creditMaxAgeSeconds", "Maximum credit age (seconds)"],
  ["reconciliationToleranceBase", "Reconciliation tolerance (pieces)"],
  ["secondaryTargetCentavos", "28-day secondary target (centavos)"],
] as const;
export function Setup({ id, command }: { id: string; command: Command }) {
  const query = usePartnerQuery<SetupData>(id, "setup");
  return (
    <State query={query}>
      {(s) => (
        <SetupForms
          key={`${id}-${s.policy?.version ?? 0}`}
          setup={s}
          command={command}
        />
      )}
    </State>
  );
}
function SetupForms({
  setup: s,
  command,
}: {
  setup: SetupData;
  command: Command;
}) {
  const p = s.policy?.settings;
  const [claimTypes, setClaimTypes] = useState(
    p?.claimTypes ?? [
      { kind: "damage", minimumEvidence: 1 },
      { kind: "promotion", minimumEvidence: 1 },
      { kind: "freight", minimumEvidence: 1 },
      { kind: "shortage", minimumEvidence: 1 },
    ],
  );
  return (
    <>
      <Panel
        title="Distributor configuration"
        detail="Sample settings · Awaiting Sunpride confirmation"
      >
        <p className="text-sm">
          Master{" "}
          {s.master
            ? `version ${s.master.version} · ${s.master.source === "sample" ? "Mock SAP" : "SAP"} · received ${when(s.master.received_at)}`
            : "needs synchronization"}
          . Policy {s.policy ? `version ${s.policy.version}` : "needs setup"}.
        </p>
      </Panel>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ActionForm
          title="Invite or update a partner user"
          submitLabel="Save partner access"
          detail="Portal users keep separate financial grants. Field representatives use the existing field app, assigned stores, PJP and MSL. Use a new email, not an employee or portal login."
          onSubmit={(f) =>
            command("invite", {
              email: value(f, "email"),
              name: value(f, "name"),
              access: value(f, "access"),
              employeeCode: value(f, "employeeCode") || undefined,
              grants:
                value(f, "access") === "field"
                  ? ["read", "dsr"]
                  : value(f, "access") === "van"
                    ? ["read", "van"]
                    : f.getAll("grant").map(String),
            })
          }
        >
          <Field label="Name">
            <input name="name" required className={fieldClass} />
          </Field>
          <Field label="Email">
            <input type="email" name="email" required className={fieldClass} />
          </Field>
          <Field label="Employee ID (required for field representatives and van operators)">
            <input name="employeeCode" maxLength={40} className={fieldClass} />
          </Field>
          <Field label="Access type">
            <select name="access" className={fieldClass}>
              <option value="portal">Distributor portal</option>
              <option value="field">
                Field representative — existing Android field app
              </option>
              <option value="van">Van operator — existing Van/Store app</option>
            </select>
          </Field>
          <fieldset className="grid grid-cols-2 gap-2">
            <legend className="mb-2 text-sm font-medium">Partner grants</legend>
            {GRANTS.map((g) => (
              <label className="text-sm" key={g}>
                <input
                  type="checkbox"
                  name="grant"
                  value={g}
                  defaultChecked={g === "read"}
                />{" "}
                {words(g)}
              </label>
            ))}
          </fieldset>
        </ActionForm>
        <ActionForm
          title="Add a warehouse or van"
          submitLabel="Save partner location"
          detail="Warehouses and vans for this distributor."
          onSubmit={(f) =>
            command("location", {
              code: value(f, "code"),
              name: value(f, "name"),
              kind: value(f, "kind"),
            })
          }
        >
          <Field label="Location code">
            <input name="code" required className={fieldClass} />
          </Field>
          <Field label="Location name">
            <input name="name" required className={fieldClass} />
          </Field>
          <Field label="Location type">
            <select name="kind" className={fieldClass}>
              <option value="warehouse">Warehouse</option>
              <option value="van">Van</option>
            </select>
          </Field>
        </ActionForm>
      </div>
      <Panel title="Current and prior partner grants">
        <SetupRecords
          id="distributor-access"
          noun="Partner grants"
          rows={s.users}
          rowKey={(u) => u.id}
          scope={s.distributor.id}
          load={async (signal) =>
            (await readPartner<SetupData>(s.distributor.id, "setup", signal))
              .users
          }
          facts={[
            ["User", (u) => u.name],
            ["Email", (u) => u.email],
            ["Grants", (u) => u.grants.map(words).join(", "), true],
            [
              "Status",
              (u) =>
                u.effective_to && Date.parse(u.effective_to) <= Date.now()
                  ? "Inactive"
                  : "Active",
              true,
            ],
            ["Effective", (u) => u.effective_from, "date"],
            ["Ends", (u) => u.effective_to, "date"],
            ["Next step", () => "Review partner access"],
          ]}
          actions={(u) =>
            !u.effective_to ? (
              <ActionForm
                title="Withdraw access"
                submitLabel="End this membership"
                onSubmit={() => command("revoke", { membershipId: u.id })}
              >
                <p className="text-xs text-muted">Access stops immediately.</p>
              </ActionForm>
            ) : null
          }
        />
        {s.usersTruncated ? (
          <p className="text-sm text-muted">
            Showing the latest 200 memberships.
          </p>
        ) : null}
      </Panel>
      <ActionForm
        title="Stock, credit and scorecard policy"
        submitLabel="Save new effective policy"
        onSubmit={(f) => {
          const settings: Record<string, unknown> = {};
          for (const [key] of POLICY_FIELDS) settings[key] = number(f, key);
          settings.requiredDocuments = f.getAll("requiredDocument").map(String);
          settings.claimTypes = claimTypes.map((_, i) => ({
            kind: value(f, `kind:${i}`),
            minimumEvidence: number(f, `evidence:${i}`),
          }));
          settings.scorecardWeights = Object.fromEntries(
            [
              "submission",
              "coverage",
              "growth",
              "stock",
              "payment",
              "infrastructure",
              "manpower",
            ].map((k) => [k, number(f, `weight:${k}`)]),
          );
          return command("policy", { settings });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {POLICY_FIELDS.map(([key, label]) => (
            <Field key={key} label={label}>
              <input
                type="number"
                min="0"
                step="1"
                name={key}
                required
                defaultValue={p?.[key]}
                className={fieldClass}
              />
            </Field>
          ))}
        </div>
        <fieldset className="flex flex-wrap gap-4">
          <legend className="mb-2 text-sm font-medium">
            Required accreditation documents
          </legend>
          {["registration", "tax", "credit"].map((k) => (
            <label key={k} className="text-sm">
              <input
                type="checkbox"
                name="requiredDocument"
                value={k}
                defaultChecked={p?.requiredDocuments.includes(k) ?? true}
              />{" "}
              {words(k)}
            </label>
          ))}
        </fieldset>
        <fieldset className="grid gap-3">
          <legend className="mb-2 text-sm font-medium">
            Claim types and required evidence
          </legend>
          {claimTypes.map((type, i) => (
            <div key={i}>
              <input type="hidden" name={`kind:${i}`} value={type.kind} />
              <input
                type="hidden"
                name={`evidence:${i}`}
                value={type.minimumEvidence}
              />
            </div>
          ))}
          <SetupRecords
            id="distributor-claim-types"
            noun="Claim types"
            rows={claimTypes.map((type, index) => ({ ...type, index }))}
            rowKey={(type) => String(type.index)}
            scope={s.distributor.id}
            load={async (signal) => {
              await readPartner<SetupData>(s.distributor.id, "setup", signal);
              return claimTypes.map((type, index) => ({ ...type, index }));
            }}
            facts={[
              ["Claim type", (type) => type.kind || "New claim type"],
              ["Minimum evidence documents", (type) => type.minimumEvidence],
              ["Next step", () => "Edit claim type"],
            ]}
            actionLabel="Edit"
          >
            {(type) => {
              const i = type.index;
              return (
                <div key={i} className="grid grid-cols-2 gap-3">
                  <Field label="Claim type">
                    <input
                      value={type.kind}
                      onChange={(e) =>
                        setClaimTypes((old) =>
                          old.map((r, n) =>
                            n === i ? { ...r, kind: e.target.value } : r,
                          ),
                        )
                      }
                      required
                      className={fieldClass}
                    />
                  </Field>
                  <Field label="Minimum evidence documents">
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={type.minimumEvidence}
                      onChange={(e) =>
                        setClaimTypes((old) =>
                          old.map((r, n) =>
                            n === i
                              ? {
                                  ...r,
                                  minimumEvidence: Number(e.target.value),
                                }
                              : r,
                          ),
                        )
                      }
                      required
                      className={fieldClass}
                    />
                  </Field>
                </div>
              );
            }}
          </SetupRecords>
          <button
            type="button"
            className="text-left text-sm underline"
            onClick={() =>
              setClaimTypes([...claimTypes, { kind: "", minimumEvidence: 1 }])
            }
          >
            Add a claim type
          </button>
        </fieldset>
        <fieldset className="grid gap-3 sm:grid-cols-4">
          <legend className="mb-2 text-sm font-medium">
            Scorecard weights (must total 100)
          </legend>
          {[
            "submission",
            "coverage",
            "growth",
            "stock",
            "payment",
            "infrastructure",
            "manpower",
          ].map((k) => (
            <Field key={k} label={words(k)}>
              <input
                name={`weight:${k}`}
                type="number"
                min="0"
                max="100"
                defaultValue={p?.scorecardWeights[k]}
                required
                className={fieldClass}
              />
            </Field>
          ))}
        </fieldset>
      </ActionForm>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <ActionForm
          title="Import a SAP master snapshot"
          submitLabel="Validate and apply snapshot"
          detail="Load products, areas and terms from SAP."
          onSubmit={async (f) => {
            const file = fileInput(f);
            if (file.size > 700000)
              throw new Error("Snapshot must be below 700 KB.");
            const body = JSON.parse(await file.text()) as Record<
              string,
              unknown
            >;
            await command("master/sync", body);
          }}
        >
          <Field label="SAP master JSON file">
            <input
              type="file"
              name="file"
              accept=".json"
              required
              className={fieldClass}
            />
          </Field>
          <p className="text-xs text-muted">
            Use the connector contract in the lane design notes. Real-source
            snapshots never simulate credit approval or SAP acknowledgements.
          </p>
        </ActionForm>
        <ActionForm
          title="Import SAP statement and primary movements"
          submitLabel="Apply source replicas"
          detail="SAP invoices and stock records · Read-only"
          onSubmit={async (f) => {
            const file = fileInput(f);
            if (file.size > 700000)
              throw new Error("File must be below 700 KB.");
            return importSummary(
              await command(
                "financial/sync",
                JSON.parse(await file.text()) as Record<string, unknown>,
              ),
            );
          }}
        >
          <Field label="SAP financial JSON file">
            <input
              type="file"
              name="file"
              accept=".json"
              required
              className={fieldClass}
            />
          </Field>
        </ActionForm>
      </div>
      <ActionForm
        title="Capability audit"
        submitLabel="Record capability audit"
        onSubmit={(f) =>
          command("audit", {
            auditDate: value(f, "date"),
            infrastructureScore: number(f, "infrastructure"),
            manpowerScore: number(f, "manpower"),
            findings: value(f, "findings"),
          })
        }
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Audit date">
            <input
              type="date"
              name="date"
              required
              defaultValue={manilaToday()}
              className={fieldClass}
            />
          </Field>
          <Field label="Infrastructure score / 100">
            <input
              type="number"
              name="infrastructure"
              min="0"
              max="100"
              required
              className={fieldClass}
            />
          </Field>
          <Field label="Manpower score / 100">
            <input
              type="number"
              name="manpower"
              min="0"
              max="100"
              required
              className={fieldClass}
            />
          </Field>
        </div>
        <Field label="Evidence and findings">
          <textarea name="findings" required className={fieldClass} />
        </Field>
      </ActionForm>
      <AuditHistory
        audits={s.audits ?? []}
        truncated={!!s.auditsTruncated}
        load={async (signal) =>
          (await readPartner<SetupData>(s.distributor.id, "setup", signal))
            .audits ?? []
        }
      />
    </>
  );
}
export function AuditHistory({
  audits,
  truncated,
  load,
}: {
  audits: NonNullable<SetupData["audits"]>;
  truncated: boolean;
  load?: (signal: AbortSignal) => Promise<NonNullable<SetupData["audits"]>>;
}) {
  return (
    <Panel
      title="Capability audits"
      detail={
        truncated
          ? "Showing the latest 50 audits."
          : "Every recorded audit, newest first."
      }
    >
      <SetupRecords
        id="distributor-capability-audits"
        noun="Capability audits"
        rows={audits}
        rowKey={(a) => a.id}
        load={async (signal) => {
          if (!load) throw new Error("Refresh this view before downloading.");
          return load(signal);
        }}
        facts={[
          ["Findings", (a) => a.findings],
          ["Audit date", (a) => a.audit_date, "date"],
          ["Infrastructure / 100", (a) => a.infrastructure_score],
          ["Manpower / 100", (a) => a.manpower_score],
          ["Recorded by", (a) => a.audited_by_name ?? "Former user", true],
          ["Recorded", (a) => a.created_at, "date"],
          ["Next step", () => "Review findings"],
        ]}
      />
    </Panel>
  );
}

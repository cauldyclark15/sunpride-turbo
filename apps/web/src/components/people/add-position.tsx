"use client";

import { Button, Input } from "@heroui/react";
import { FormField } from "@sunpride/ui";
import { useCallback, useState, type FormEvent } from "react";
import { Drawer } from "../cockpit/kit/drawer";
import { api, useMutation } from "../master-data/api";
import { AdminSelectField } from "../org-admin";
import { useFormTelemetry } from "../../lib/telemetry";

export function AddPosition() {
  const create = useMutation(api.sfa.positions.create);
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const telemetry = useFormTelemetry("position_create", {
    required: ["label", "code", "category"],
  });
  const { abandon } = telemetry;
  const close = useCallback(() => {
    abandon("close");
    setOpen(false);
  }, [abandon]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const data = new FormData(event.currentTarget);
    const label = String(data.get("label") ?? "").trim();
    const code = String(data.get("code") ?? "").trim();
    const category = String(data.get("category") ?? "");
    setError("");
    if (!label || !code) {
      setError("Enter a position name and code.");
      return;
    }
    setPending(true);
    try {
      await telemetry.run(() => create({ label, code, category }));
      setOpen(false);
      setNotice(
        `${label} added. Select it in Position when adding or editing a person, then Save.`,
      );
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Could not add the position. Try again.",
      );
    } finally {
      setPending(false);
    }
  }

  return (
    <section aria-label="Job positions" className="grid gap-2">
      <div>
        <Button
          variant="outline"
          onPress={() => {
            setError("");
            setNotice("");
            setOpen(true);
          }}
        >
          Add position
        </Button>
      </div>
      {notice ? (
        <p role="status" className="text-sm text-success">
          {notice}
        </p>
      ) : null}
      <Drawer open={open} title="Add position" onClose={close}>
        {open ? (
          <form {...telemetry.bind} onSubmit={submit} className="grid gap-4">
            <p className="text-sm text-muted">
              Add a job title such as Junior Salesman. This does not change
              anyone’s role, permissions, account or routes. Each person must
              use their own account.
            </p>
            <FormField label="Position name">
              <Input
                name="label"
                required
                maxLength={200}
                placeholder="e.g. Junior Salesman"
              />
            </FormField>
            <FormField label="Position code">
              <Input
                name="code"
                required
                maxLength={40}
                pattern="[A-Za-z0-9][A-Za-z0-9_-]{0,39}"
                placeholder="e.g. JR_SALESMAN"
              />
              <p className="text-xs text-muted">
                Use a unique code with letters, numbers, underscores or dashes.
              </p>
            </FormField>
            <AdminSelectField
              name="category"
              label="Category"
              defaultValue="field"
              required
              options={[
                { id: "field", label: "Field sales" },
                { id: "specialist", label: "Specialist" },
                { id: "supervisory", label: "Supervisory" },
                { id: "leadership", label: "Leadership" },
                { id: "support", label: "Office support" },
              ]}
            />
            <p className="text-xs text-muted">
              Category groups positions for field planning; it does not grant
              access or copy another position’s targets.
            </p>
            {error ? (
              <p role="alert" className="text-sm text-danger">
                {error}
              </p>
            ) : null}
            <div className="flex gap-2">
              <Button type="submit" variant="primary" isPending={pending}>
                Add position
              </Button>
              <Button type="button" variant="outline" onPress={close}>
                Cancel
              </Button>
            </div>
          </form>
        ) : null}
      </Drawer>
    </section>
  );
}

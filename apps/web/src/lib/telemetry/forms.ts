/**
 * Form telemetry: form_start / form_field_error / form_submit / form_abandon.
 * Only field NAMES are ever recorded; values are compared locally to notice
 * edits and are never sent.
 */
import { telemetry, track, type EventType } from "./client";
import { mask } from "./redact";

export type FormMode = "new" | "edit" | "draft";
export type SubmitResult =
  | "success"
  | "validation_failed"
  | "server_rejected"
  | "queued_offline"
  | "error";
export type AbandonReason =
  "navigate" | "back" | "background" | "session_end" | "close" | "saved_draft";

export type FormTrackerOptions = {
  mode?: FormMode;
  /** Field names that must be filled to submit (or a reader for forms found in the page). */
  required?: readonly string[] | (() => readonly string[]);
};

type Emit = (
  type: EventType,
  props: Record<string, unknown>,
  screen?: string | null,
) => void;

function currentScreen() {
  try {
    return telemetry().currentScreen();
  } catch {
    return null;
  }
}

/** True when a field counts as filled. Only the answer leaves this function, never the value. */
export function isFilled(value: unknown): boolean {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object")
    return Object.values(value as Record<string, unknown>).some(isFilled);
  return true;
}

function fingerprint(value: unknown) {
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return String(value);
  }
}

export class FormTracker {
  private startedAt = 0;
  private started = false;
  private readonly filled = new Set<string>();
  private lastField: string | null = null;
  private baseline: Map<string, string> | null = null;
  /** The page the form was started on: an abandon after leaving it is reported there. */
  private startScreen: string | null = null;

  constructor(
    readonly form: string,
    private options: FormTrackerOptions = {},
    private readonly emit: Emit = track,
    private readonly now: () => number = Date.now,
    private readonly screenNow: () => string | null = currentScreen,
  ) {}

  get active() {
    return this.started;
  }

  /** First interaction emits form_start; later ones only move `last_field`. */
  interact(field?: string | null) {
    if (field) this.lastField = field;
    if (this.started) return;
    this.started = true;
    this.startedAt = this.now();
    this.startScreen = this.screenNow();
    this.emit("form_start", {
      form: this.form,
      mode: this.options.mode ?? "new",
    });
  }

  /** A field became filled or empty (from a DOM event). Counts as interaction. */
  setFilled(field: string, filled: boolean) {
    if (filled) this.filled.add(field);
    else this.filled.delete(field);
    this.interact(field);
  }

  /**
   * Controlled forms pass their whole state: the first render is the
   * baseline; a later change to any key is an interaction on that field.
   */
  setValues(values: Record<string, unknown>, userDriven = true) {
    const prints = new Map(
      Object.entries(values).map(([key, value]) => [key, fingerprint(value)]),
    );
    for (const [key, value] of Object.entries(values))
      if (isFilled(value)) this.filled.add(key);
      else this.filled.delete(key);
    if (!this.baseline || !userDriven) {
      this.baseline = prints;
      return;
    }
    const changed = [...prints].filter(
      ([key, print]) => this.baseline!.get(key) !== print,
    );
    this.baseline = prints;
    for (const [key] of changed) this.interact(key);
  }

  /** Updates the required field NAMES (they can depend on what was chosen). */
  setRequired(names: readonly string[]) {
    this.options = { ...this.options, required: names };
  }

  missingRequired(): string[] {
    const required = this.options.required;
    const names =
      typeof required === "function" ? required() : (required ?? []);
    return names.filter((name) => !this.filled.has(name));
  }

  fieldError(field: string, code: string) {
    this.interact(field);
    this.emit("form_field_error", { form: this.form, field, code });
  }

  /** Submit attempt. `success`/`queued_offline` finish the form; later edits start it again. */
  submit(result: SubmitResult, missingFields?: readonly string[]) {
    this.interact();
    this.emit("form_submit", {
      form: this.form,
      result,
      missing_fields: [
        ...(missingFields ??
          (result === "validation_failed" ? this.missingRequired() : [])),
      ],
      duration_ms: this.now() - this.startedAt,
    });
    if (result === "success" || result === "queued_offline") this.reset();
  }

  /** Left without a successful submit. Silent when the form was never touched. */
  abandon(reason: AbandonReason) {
    if (!this.started) return;
    this.emit(
      "form_abandon",
      {
        form: this.form,
        filled_fields: [...this.filled].sort(),
        missing_required: this.missingRequired(),
        last_field: this.lastField,
        duration_ms: this.now() - this.startedAt,
        reason,
      },
      this.startScreen ?? undefined,
    );
    this.reset();
  }

  private reset() {
    this.started = false;
    this.lastField = null;
  }
}

type FieldElement = Element & {
  name?: string;
  type?: string;
  value?: unknown;
  checked?: boolean;
};

/** A field's stable NAME (name / data-field / data-testid / plain id / aria-label). Never its value. */
export function fieldName(element: Element | null): string | null {
  if (!element || typeof element.getAttribute !== "function") return null;
  const candidates = [
    element.getAttribute("name"),
    element.getAttribute("data-field"),
    element.getAttribute("data-testid"),
  ];
  for (const candidate of candidates)
    if (candidate && /^[\w.[\]-]{1,60}$/.test(candidate)) return candidate;
  const id = element.getAttribute("id");
  if (
    id &&
    /^[a-z][\w-]{1,40}$/i.test(id) &&
    !/^(react-aria|radix|headlessui)/i.test(id)
  )
    return id;
  const label = element.getAttribute("aria-label");
  if (label) return mask(label).slice(0, 40);
  return null;
}

/** Whether a control holds something. Only this boolean is used. */
export function controlFilled(element: FieldElement): boolean {
  if (element.type === "checkbox" || element.type === "radio")
    return Boolean(element.checked);
  return typeof element.value === "string"
    ? element.value.trim().length > 0
    : false;
}

// ----- how a form was left -----------------------------------------------

let lastNavigation: { kind: "back" | "navigate"; at: number } | null = null;

/** The runtime notes Back (popstate) and in-app navigation so unmounting forms know why. */
export function noteNavigation(kind: "back" | "navigate", at = Date.now()) {
  if (
    kind === "navigate" &&
    lastNavigation?.kind === "back" &&
    at - lastNavigation.at < 1500
  )
    return;
  lastNavigation = { kind, at };
}

/** Why a form disappeared: Back, a route change, or it was just closed (dialog, tab switch). */
export function leaveReason(
  addressAtMount: string,
  address: string,
  now = Date.now(),
): AbandonReason {
  if (lastNavigation?.kind === "back" && now - lastNavigation.at < 2000)
    return "back";
  if (address !== addressAtMount) return "navigate";
  return "close";
}

/** Maps a thrown save error to the contract's submit result. */
export function resultForError(error: unknown): SubmitResult {
  const status =
    typeof error === "object" && error !== null && "status" in error
      ? Number((error as { status: unknown }).status)
      : NaN;
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String((error as { code: unknown }).code)
      : "";
  if (code === "network_error") return "error";
  if (status >= 400 && status < 500) return "server_rejected";
  return "error";
}

/** Field names a 400/422 error envelope blames (`details.errors[].field`), for form_field_error. */
export function serverFieldErrors(
  error: unknown,
): Array<{ field: string; code: string }> {
  try {
    const details = (error as { details?: unknown }).details as
      { errors?: unknown; fields?: unknown } | undefined;
    const list = Array.isArray(details?.errors) ? details.errors : [];
    return list
      .map((item) => {
        const entry = item as Record<string, unknown>;
        const field = entry.field ?? entry.path ?? entry.name;
        return typeof field === "string" && /^[\w.[\]-]{1,60}$/.test(field)
          ? {
              field,
              code:
                typeof entry.code === "string"
                  ? entry.code.slice(0, 40)
                  : "invalid",
            }
          : null;
      })
      .filter((item): item is { field: string; code: string } => item !== null)
      .slice(0, 20);
  } catch {
    return [];
  }
}

/**
 * Page-wide automatic capture (browser only): session lifecycle, flush timer,
 * uncaught errors and rejections, connectivity, rage clicks and plain
 * `<form>`s that no component wired with `useFormTelemetry`.
 */
import { telemetry, reportError, track, FLUSH_INTERVAL_MS } from "./client";
import {
  FormTracker,
  controlFilled,
  fieldName,
  noteNavigation,
  type AbandonReason,
} from "./forms";
import {
  RageClickDetector,
  clickTarget,
  describeTarget,
  isDisabledControl,
} from "./rage";

const SUBMIT_WAIT_MS = 8000;

type AutoForm = {
  tracker: FormTracker;
  form: HTMLFormElement;
  pendingSince: number | null;
  invalid: Set<string>;
  timer?: ReturnType<typeof setTimeout>;
};

const autoForms = new Map<HTMLFormElement, AutoForm>();

/** Search/filter boxes are not data entry. Forms opt out with data-telemetry="off". */
function skipForm(form: HTMLFormElement) {
  if (form.closest("[data-telemetry-form]")) return true;
  if (form.getAttribute("data-telemetry") === "off") return true;
  if (form.getAttribute("role") === "search") return true;
  const fields = Array.from(form.elements).filter(
    (element) =>
      /^(INPUT|SELECT|TEXTAREA)$/.test(element.tagName) &&
      !/^(hidden|submit|button|reset)$/.test(
        (element as HTMLInputElement).type,
      ),
  );
  return (
    fields.length === 0 ||
    (fields.length === 1 && (fields[0] as HTMLInputElement).type === "search")
  );
}

function autoFormId(form: HTMLFormElement) {
  for (const attribute of ["data-telemetry-id", "id", "name", "aria-label"]) {
    const value = form.getAttribute(attribute);
    if (value && /^[a-z][\w-]{1,40}$/i.test(value)) return value.toLowerCase();
  }
  const index = Array.from(document.forms).indexOf(form);
  return `${telemetry().currentScreen() ?? "page"}#form${index + 1}`;
}

function requiredNames(form: HTMLFormElement) {
  return Array.from(form.querySelectorAll("[required],[aria-required='true']"))
    .map((element) => fieldName(element))
    .filter((name): name is string => Boolean(name));
}

function autoForm(target: EventTarget | null): AutoForm | null {
  const element = target as Element | null;
  const form = element?.closest?.("form") as HTMLFormElement | null;
  if (!form || skipForm(form)) return null;
  let entry = autoForms.get(form);
  if (!entry) {
    entry = {
      form,
      tracker: new FormTracker(autoFormId(form), {
        required: () => requiredNames(form),
      }),
      pendingSince: null,
      invalid: new Set(),
    };
    autoForms.set(form, entry);
  }
  return entry;
}

function settle(entry: AutoForm, result: Parameters<FormTracker["submit"]>[0]) {
  if (entry.timer) clearTimeout(entry.timer);
  entry.pendingSince = null;
  entry.tracker.submit(result);
}

/** Abandons auto-tracked forms that left the page (dialog closed, route changed). */
export function sweepForms(reason: AbandonReason = "close") {
  for (const [form, entry] of autoForms)
    if (!form.isConnected) {
      if (entry.pendingSince !== null) settle(entry, "success");
      entry.tracker.abandon(reason);
      autoForms.delete(form);
    }
}

function wire(
  cleanups: Array<() => void>,
  target: EventTarget,
  type: string,
  handler: (event: Event) => void,
  capture = true,
) {
  const safe = (event: Event) => {
    try {
      handler(event);
    } catch {
      // telemetry never breaks the page
    }
  };
  target.addEventListener(type, safe, { capture, passive: true });
  cleanups.push(() => target.removeEventListener(type, safe, { capture }));
}

let started = false;

/** Installs every page-wide listener once. Returns an uninstall (tests, hot reload). */
export function startTelemetry(): () => void {
  if (typeof window === "undefined" || started) return () => {};
  const t = telemetry();
  if (!t.enabled) return () => {};
  started = true;
  const cleanups: Array<() => void> = [];
  t.begin();

  const timer = setInterval(() => {
    sweepForms("close");
    void t.flush();
  }, FLUSH_INTERVAL_MS);
  cleanups.push(() => clearInterval(timer));

  // Session and delivery.
  wire(cleanups, document, "visibilitychange", () => {
    if (document.visibilityState === "hidden") t.hidden();
    else t.visible();
  });
  let lastScreen: string | null = null;
  wire(cleanups, window, "pagehide", () => {
    lastScreen = t.currentScreen();
    t.pagehide();
  });
  wire(cleanups, window, "pageshow", (event) => {
    if (!(event as PageTransitionEvent).persisted) return;
    t.begin();
    if (lastScreen) t.setScreen(lastScreen);
  });
  wire(cleanups, window, "popstate", () => noteNavigation("back"));

  // Errors.
  wire(cleanups, window, "error", (event) => {
    const errorEvent = event as ErrorEvent;
    if (!(errorEvent instanceof ErrorEvent)) return; // resource load errors
    if (/ResizeObserver loop/.test(errorEvent.message ?? "")) return;
    reportError(
      "js",
      errorEvent.error ?? new Error(errorEvent.message || "Script error"),
    );
  });
  wire(cleanups, window, "unhandledrejection", (event) => {
    const reason = (event as PromiseRejectionEvent).reason;
    if ((reason as { name?: string } | null)?.name === "AbortError") return;
    if ((reason as { code?: string } | null)?.code === "aborted") return;
    reportError("unhandled_rejection", reason);
  });

  // Connectivity.
  let offlineSince: number | null =
    navigator.onLine === false ? Date.now() : null;
  wire(cleanups, window, "offline", () => {
    offlineSince = Date.now();
    track("connectivity", { state: "offline" });
  });
  wire(cleanups, window, "online", () => {
    track("connectivity", {
      state: "online",
      ...(offlineSince !== null
        ? { offline_for_s: Math.round((Date.now() - offlineSince) / 1000) }
        : {}),
    });
    offlineSince = null;
    void t.flush();
  });

  // Rage clicks.
  const rage = new RageClickDetector();
  let lastDisabled: { target: Element; at: number } | null = null;
  wire(cleanups, document, "click", (event) => {
    const hit = event.target as Element | null;
    if (!hit?.getAttribute) return;
    const target = clickTarget(hit);
    if (rage.click(target, Date.now()))
      track("rage_click", {
        screen: t.currentScreen(),
        target: describeTarget(target),
        reason: "repeat",
      });
    if (target.closest?.("a[href]")) noteNavigation("navigate");
  });
  wire(cleanups, document, "pointerdown", (event) => {
    const hit = event.target as Element | null;
    if (!hit?.getAttribute || !isDisabledControl(hit)) return;
    const target = clickTarget(hit);
    const now = Date.now();
    if (lastDisabled?.target === target && now - lastDisabled.at < 2000) return;
    lastDisabled = { target, at: now };
    track("rage_click", {
      screen: t.currentScreen(),
      target: describeTarget(target),
      reason: "disabled",
    });
  });

  // Plain <form>s nobody wired explicitly.
  const onField = (event: Event) => {
    const entry = autoForm(event.target);
    if (!entry || !event.isTrusted) return;
    const name = fieldName(event.target as Element);
    if (name)
      entry.tracker.setFilled(
        name,
        controlFilled(event.target as HTMLInputElement),
      );
    else entry.tracker.interact();
  };
  wire(cleanups, document, "input", onField);
  wire(cleanups, document, "change", onField);
  wire(cleanups, document, "invalid", (event) => {
    const entry = autoForm(event.target);
    if (!entry) return;
    const name = fieldName(event.target as Element) ?? "unnamed";
    if (!entry.invalid.size)
      queueMicrotask(() => {
        const names = [...entry.invalid];
        entry.invalid.clear();
        for (const field of names) entry.tracker.fieldError(field, "invalid");
        settle(entry, "validation_failed");
      });
    entry.invalid.add(name);
  });
  wire(cleanups, document, "submit", (event) => {
    const entry = autoForm(event.target);
    if (!entry) return;
    entry.pendingSince = Date.now();
    if (entry.timer) clearTimeout(entry.timer);
    entry.timer = setTimeout(() => {
      if (entry.pendingSince === null) return;
      // No save call followed: the app's own checks stopped it, or it closed without one.
      if (entry.form.isConnected) {
        entry.pendingSince = null;
        entry.tracker.submit("validation_failed");
      } else settle(entry, "success");
    }, SUBMIT_WAIT_MS);
  });
  cleanups.push(
    t.onApiCall((info) => {
      if (info.method === "GET") return;
      for (const entry of autoForms.values()) {
        if (entry.pendingSince === null) continue;
        const status = info.status;
        settle(
          entry,
          status >= 200 && status < 300
            ? "success"
            : status >= 400 && status < 500
              ? "server_rejected"
              : "error",
        );
      }
    }),
  );
  cleanups.push(
    t.onLifecycle((signal) => {
      for (const entry of autoForms.values()) entry.tracker.abandon(signal);
    }),
  );

  return () => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    autoForms.clear();
    started = false;
  };
}

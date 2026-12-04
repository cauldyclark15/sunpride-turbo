"use client";

import { useEffect, useMemo, useRef, type SyntheticEvent } from "react";
import { telemetry } from "./client";
import {
  FormTracker,
  controlFilled,
  fieldName,
  leaveReason,
  resultForError,
  serverFieldErrors,
  type AbandonReason,
  type FormMode,
  type SubmitResult,
} from "./forms";

function address() {
  try {
    return `${window.location.pathname}${window.location.search}`;
  } catch {
    return "";
  }
}

export type FormTelemetryOptions = {
  mode?: FormMode;
  /** Field names that must be filled to submit (names as in `values`, or input `name`s). */
  required?: readonly string[];
  /** Controlled forms: the current form state. Keys are field names; values never leave the browser. */
  values?: Record<string, unknown>;
};

export type FormTelemetry = {
  /** Spread on the form's container: captures input/change/focus inside it (portals included). */
  bind: {
    "data-telemetry-form": string;
    onInputCapture: (event: SyntheticEvent) => void;
    onChangeCapture: (event: SyntheticEvent) => void;
    onFocusCapture: (event: SyntheticEvent) => void;
    onPointerDownCapture: () => void;
    onKeyDownCapture: () => void;
  };
  submitted: (result: SubmitResult, missingFields?: readonly string[]) => void;
  fieldError: (field: string, code: string) => void;
  abandon: (reason: AbandonReason) => void;
  /** Runs a save: success -> form_submit success; a thrown error -> server_rejected / error (re-thrown). */
  run: <T>(save: () => Promise<T>) => Promise<T>;
};

/**
 * Form telemetry for one data-entry form (contract v1): form_start on the first
 * real input, form_field_error, form_submit, and form_abandon when the form
 * is left (route change, Back, dialog closed, tab closed, 10 min hidden).
 */
export function useFormTelemetry(
  form: string,
  options: FormTelemetryOptions = {},
): FormTelemetry {
  const mode = options.mode ?? "new";
  const tracker = useMemo(() => new FormTracker(form, { mode }), [form, mode]);
  const requiredKey = (options.required ?? []).join("\u0000");
  useEffect(() => {
    tracker.setRequired(requiredKey ? requiredKey.split("\u0000") : []);
  }, [tracker, requiredKey]);
  const touched = useRef(false);
  const controlled = options.values !== undefined;

  useEffect(() => {
    const mountedAt = address();
    let off = () => {};
    try {
      off = telemetry().onLifecycle((signal) => tracker.abandon(signal));
    } catch {
      // telemetry unavailable
    }
    return () => {
      off();
      setTimeout(() => {
        try {
          tracker.abandon(leaveReason(mountedAt, address()));
        } catch {
          // never break the page
        }
      }, 0);
    };
  }, [tracker]);

  const values = options.values;
  useEffect(() => {
    if (!values) return;
    try {
      // Before the user touches the form, changes are data loading in: baseline only.
      tracker.setValues(values, touched.current);
    } catch {
      // never break the page
    }
  }, [tracker, values]);

  return useMemo<FormTelemetry>(() => {
    const onField = (event: SyntheticEvent) => {
      try {
        touched.current = true;
        const target = event.target as HTMLInputElement;
        const name = fieldName(target);
        if (controlled || !name) tracker.interact(name);
        else tracker.setFilled(name, controlFilled(target));
      } catch {
        // never break the page
      }
    };
    return {
      bind: {
        "data-telemetry-form": form,
        onInputCapture: onField,
        onChangeCapture: onField,
        onFocusCapture: (event) => {
          try {
            if (tracker.active)
              tracker.interact(fieldName(event.target as Element));
          } catch {
            // never break the page
          }
        },
        onPointerDownCapture: () => {
          touched.current = true;
        },
        onKeyDownCapture: () => {
          touched.current = true;
        },
      },
      submitted: (result, missing) => {
        try {
          if (result === "success" || result === "queued_offline")
            touched.current = false;
          tracker.submit(result, missing);
        } catch {
          // never break the page
        }
      },
      fieldError: (field, code) => {
        try {
          tracker.fieldError(field, code);
        } catch {
          // never break the page
        }
      },
      abandon: (reason) => {
        try {
          touched.current = false;
          tracker.abandon(reason);
        } catch {
          // never break the page
        }
      },
      run: async (save) => {
        try {
          const result = await save();
          try {
            // The reload after a save is data, not typing.
            touched.current = false;
            tracker.submit("success");
          } catch {
            // never break the page
          }
          return result;
        } catch (error) {
          try {
            for (const { field, code } of serverFieldErrors(error))
              tracker.fieldError(field, code);
            tracker.submit(resultForError(error));
          } catch {
            // never break the page
          }
          throw error;
        }
      },
    };
  }, [tracker, form, controlled]);
}

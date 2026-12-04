/**
 * Website telemetry (SP-0276). Contract: ~/cnc/_plans/telemetry/CONTRACT.md.
 * Records technical events only: route templates, field NAMES, redacted
 * errors. Never typed values, names, photos or locations.
 */
export {
  configureTelemetry,
  reportError,
  telemetry,
  track,
  Telemetry,
  TELEMETRY_ENDPOINT,
} from "./client";
export type {
  ApiCallInfo,
  ErrorKind,
  EventType,
  TelemetryDeps,
} from "./client";
export { startTelemetry, sweepForms } from "./capture";
export {
  FormTracker,
  noteNavigation,
  resultForError,
  serverFieldErrors,
} from "./forms";
export type { AbandonReason, FormMode, SubmitResult } from "./forms";
export { processRef, processStep, trackProcess } from "./process";
export type { ProcessName } from "./process";
export { endpointTemplate, routeTemplate } from "./templates";
export { mask } from "./redact";
export { useFormTelemetry } from "./use-form-telemetry";
export type { FormTelemetry, FormTelemetryOptions } from "./use-form-telemetry";

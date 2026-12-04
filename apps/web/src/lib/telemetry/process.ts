/** `process` events for multi-step flows (sign-in, password reset, approvals, phones). */
import { track } from "./client";
import { sha256Hex16 } from "./redact";

export type ProcessName =
  "sign_in" | "password_reset" | "customer_enrollment" | "phone_register";

type ProcessExtra = { ref?: string; error_code?: string };

/** `ref` is the first 16 hex of sha256(record id): never the raw id. */
export function processRef(id: string): Promise<string> {
  return sha256Hex16(id);
}

export function processStep(
  process: ProcessName,
  step: string,
  status: "started" | "completed" | "failed" | "abandoned",
  extra: ProcessExtra = {},
) {
  track("process", { process, step, status, ...extra });
}

function errorCode(error: unknown) {
  if (typeof error === "object" && error !== null) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === "string" && /^[\w.-]{1,60}$/.test(code)) return code;
    const name = (error as { name?: unknown }).name;
    if (typeof name === "string") return name.slice(0, 60);
  }
  return "unknown";
}

/**
 * Wraps one step: `started`, then `completed` or `failed` (with the error
 * code). The step's own result or error passes through untouched.
 */
export async function trackProcess<T>(
  process: ProcessName,
  step: string,
  run: () => Promise<T>,
  options: { id?: string | null } = {},
): Promise<T> {
  let ref: string | undefined;
  try {
    if (options.id) ref = await processRef(options.id);
  } catch {
    ref = undefined;
  }
  const extra = ref ? { ref } : {};
  processStep(process, step, "started", extra);
  try {
    const result = await run();
    processStep(process, step, "completed", extra);
    return result;
  } catch (error) {
    processStep(process, step, "failed", {
      ...extra,
      error_code: errorCode(error),
    });
    throw error;
  }
}

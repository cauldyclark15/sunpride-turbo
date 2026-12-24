/**
 * Normalized API error. Every failure the data layer surfaces — an error
 * envelope from the Bun API (`{"error":{"code","message","retryable"}}`), a
 * network failure, an aborted request or a malformed response — becomes one
 * of these, so feature code branches on `code`, never on transport details.
 */
export class ApiError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  /** HTTP status, or 0 when no response arrived (network, abort, parse). */
  readonly status: number;
  /** The envelope's `details` when the server sent one (e.g. `{ errors: [...] }` on 422). */
  readonly details: unknown;

  constructor(init: {
    code: string;
    message: string;
    retryable?: boolean;
    status?: number;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "ApiError";
    this.code = init.code;
    this.retryable = init.retryable ?? false;
    this.status = init.status ?? 0;
    this.details = init.details;
  }

  /** Display copy only; the original message/code stay available to callers. */
  get userMessage(): string {
    return userErrorMessage(this.code, this.message, this.status);
  }

  toJSON(): NormalizedError {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
    };
  }
}

/** Exact known refusals, not a pass-through for arbitrary diagnostics.
 * Match both code and sentence: shared codes can describe different next steps.
 */
const refusalMessages: ReadonlyArray<readonly [string, string, string]> = [
  [
    "invalid_request",
    "Explain the van's remaining stock before signing.",
    "Stock remains on the van. Enter Left on van and a reason, then Save count before closing.",
  ],
  [
    "conflict",
    "This van has another open day.",
    "This van has another open day. Finish that day in Van trips, then start loading.",
  ],
  [
    "negative_stock",
    "Insufficient available stock",
    "Not enough stock at the depot. Lower the loaded quantity or receive stock there, then try again.",
  ],
  [
    "negative_stock",
    "Insufficient unreserved lot stock",
    "Not enough usable stock at the depot. Check the batches or lower the loaded quantity, then try again.",
  ],
  [
    "price_unknown",
    "Set up the missing prices and create a corrected order before approval",
    "Prices are missing. Set up prices, then create a corrected order before approval.",
  ],
  [
    "price_unknown",
    "This order was priced before VAT was added to before-VAT prices. Create a corrected order before approval",
    "This order is missing VAT. Create a corrected order before approval.",
  ],
  [
    "credit_unavailable",
    "SAP credit is unknown or stale; keep this document pending",
    "Credit could not be checked. Keep this pending and try again later.",
  ],
  [
    "credit_required",
    "SAP refused the credit amount; request a credit exception",
    "Credit was refused. Request a credit exception before approval.",
  ],
  [
    "credit_expired",
    "Refresh SAP credit before confirming",
    "The credit check expired. Check credit again before approval.",
  ],
  [
    "credit_conflict",
    "Credit facts changed",
    "Credit details changed. Refresh and check credit again.",
  ],
  [
    "business_rule",
    "This key is already registered; manage the existing phone instead",
    'This phone is already registered. Open it in Setup > Phones and choose "Give to another person".',
  ],
  [
    "business_rule",
    "This phone is not known yet. On the phone tap Check again, then it appears in the list above.",
    "This phone is not in the list yet. Tap Check again on the phone, then refresh the waiting list.",
  ],
  [
    "business_rule",
    "More than one phone matches. Choose the phone from the waiting list above.",
    "More than one phone matches. Choose the phone from the waiting list.",
  ],
  [
    "business_rule",
    "This phone was already registered or rejected. Refresh the waiting list above.",
    "This phone was already registered or rejected. Refresh the waiting list.",
  ],
  [
    "conflict",
    "This phone was already registered or rejected",
    "This phone was already registered or rejected. Refresh the waiting list.",
  ],
  [
    "business_rule",
    "Finish the pending recovery or handover before reinstating this phone",
    "This phone has an unfinished recovery or handover. Finish it before reinstating the phone.",
  ],
  [
    "invalid_request",
    "Finish the linked trips first.",
    "Some linked trips are still open. Finish those trips, then close the week.",
  ],
  [
    "device_unavailable",
    "This phone is assigned to another person. Ask the office to check Setup > Phones.",
    "This phone is assigned to another person. Ask the office to check Setup > Phones.",
  ],
  [
    "business_rule",
    "Send { customer, level }.",
    "Choose a customer and a level, then try again.",
  ],
  [
    "invalid_request",
    "Identity endpoint origin mismatch",
    "The sign-in address does not match. Open Sign in from this website and try again.",
  ],
  [
    "out_of_scope",
    "Requested scope is outside your organizational scope",
    "This is outside your area. Ask the office for access.",
  ],
  [
    "out_of_scope",
    "Price conditions are maintained at national office scope",
    "Price conditions are managed by the national office. Ask them to update the prices.",
  ],
];

/** Plain screen copy. Never change the error's identity, retry rules or details. */
export function userErrorMessage(
  code: string,
  message: string,
  status = 0,
): string {
  const text = message.replace(/\s+/g, " ").trim();
  const refusal = refusalMessages.find(
    ([knownCode, knownMessage]) => code === knownCode && text === knownMessage,
  );
  if (refusal) return refusal[2];
  if (code === "no_scope")
    return "Your account has no area assigned. Ask the office to set it.";
  if (code === "stale_version")
    return "Details changed. Refresh, then try again.";
  // The HTTP envelope's 4xx message is an intentional refusal, not an exception
  // dump. Keep its reason before the broad permission/conflict fallbacks. Do not
  // admit transport/parse/internal errors merely because they carry a status.
  if (
    status >= 400 &&
    (status < 500 ||
      (status === 503 &&
        /_(unavailable|unconfigured|setup|retry)$/.test(code))) &&
    !/^(unknown_error|server_error|internal|invalid_response|response_too_large|http_error)$/.test(
      code,
    )
  ) {
    const reason = plainRefusal(text, code);
    if (reason) return reason;
  }
  if (code === "unauthenticated" || code === "session_expired")
    return "Sign-in ended. Tap Sign in.";
  if (code === "forbidden" || code === "permission_denied")
    return "Not allowed. Ask the office for access.";
  if (code === "out_of_scope")
    return "This is outside your area. Ask the office for access.";
  if (code === "not_found") return "Item unavailable. Refresh the list.";
  if (code === "conflict" || code === "stale_version")
    return "Details changed. Refresh, then try again.";
  if (code === "rate_limited")
    return "Too many attempts. Wait, then try again.";
  if (code === "network_error")
    return "No connection. Check your signal, then try again.";
  if (code === "aborted") return "Stopped. Tap Try again.";
  const technical =
    /\b(sync\w*|outbox|queue\w*|projection\w*|posting|version|device\s*id|envelope|idempotenc\w*|payload|server|database|schema|canonical|bootstrap|ledger|endpoint|HTTP|SQL|SP-\d+)\b|[{}_]|https?:\/\/|[a-f\d]{8}-[a-f\d-]{27,}/i;
  // Short field errors retain the useful field name; arbitrary diagnostics don't.
  if (
    !technical.test(text) &&
    text.split(" ").length <= 6 &&
    /required|missing|invalid|choose|enter|select|too (long|short|large)|not match/i.test(
      text,
    )
  )
    return `${text.replace(/[.!]$/, "")}. Check details.`;
  return "Could not finish. Check details, then try again.";
}

/** Keep authored business sentences, never raw identifiers, objects or diagnostics. */
function plainRefusal(text: string, code: string): string | undefined {
  if (
    !text ||
    text === code ||
    /^(invalid request|not allowed|not found|conflict|forbidden|sign in required|insufficient permission|something went wrong|the request could not be completed)\.?$/i.test(
      text,
    ) ||
    /\b(SQL|HTTP|database|schema|stack|diagnostic\w*|internal|envelope|payload|endpoint|TypeError|ReferenceError)\b|[{}]|<\/?[a-z][^>]*>|https?:\/\/|[a-f\d]{8}-[a-f\d-]{27,}|\bat\s+\S+\.(?:js|ts):\d+/i.test(
      text,
    )
  )
    return undefined;
  const plain = text
    .replace(/\bdevice\s*id\b/gi, "phone")
    .replace(/\bidempotency key\b/gi, "request reference")
    .replace(/\bidempotenc\w*\b/gi, "repeat request")
    .replace(/\brebootstrap\b|\bbootstrap\b/gi, "download the latest details")
    .replace(/\boutbox\b/gi, "unsent work")
    .replace(/\bqueue\b/gi, "list")
    .replace(/\bprojection\b/gi, "saved view")
    .replace(/\bposting\b/gi, "saving")
    .replace(/\bversions\b/gi, "copies")
    .replace(/\bversion\b/gi, "copy")
    .replace(/\bcanonical\b/gi, "saved")
    .replace(/\bledger\b/gi, "stock records")
    .replace(/\bbase units\b/gi, "pieces")
    .replace(/\bbase unit\b/gi, "piece")
    .replace(/\bmaster data\b/gi, "setup lists")
    .replace(/\breconciliation\b/gi, "check")
    .replace(/\breconciled\b/gi, "checked")
    .replace(/\breconcile\b/gi, "check")
    .replace(/\beffective date\b/gi, "start date")
    .replace(/\bselected scope\b/gi, "selected area")
    .replace(/\bsync\w*\b/gi, "refresh")
    .replace(/\borganizational scope\b|\borg scope\b|\bscope\b/gi, "area")
    .replace(/\bdevice\b/gi, "phone");
  if (!/[a-z]/i.test(plain) || /^[a-z\d_:-]+$/.test(text)) return undefined;
  const sentence = plain.replace(/[.!;]$/, "");
  // Keep an existing instruction intact. Otherwise add a correction step rather
  // than suggesting a blind retry or claiming every 409 is stale data.
  return /(?:^|[.!?;:]\s+)(?:please\s+)?(choose|enter|select|ask|open|finish|refresh|check|try|wait|keep|create|correct|remove|use|save|sign in|contact|request|split|reduce|upload|download|tap|click|review|set up)\b/i.test(
    plain,
  )
    ? `${sentence}.`
    : `${sentence}. Check the details before trying again.`;
}

/** Use when an action has its own fallback but must not discard an API refusal. */
export function actionErrorMessage(error: unknown, fallback: string): string {
  if (!(error instanceof ApiError)) return fallback;
  const message = error.userMessage;
  return message === "Could not finish. Check details, then try again."
    ? fallback
    : message;
}

export type NormalizedError = {
  code: string;
  message: string;
  retryable: boolean;
};

const STATUS_CODES: Record<number, string> = {
  400: "invalid",
  401: "unauthenticated",
  403: "forbidden",
  404: "not_found",
  409: "conflict",
  422: "business_rule",
  429: "rate_limited",
};

/** Default retryability when the server did not say: rate limits and 5xx only. */
function retryableStatus(status: number) {
  return status === 429 || status >= 500;
}

/** Builds an ApiError from an HTTP status and a parsed (possibly absent) body. */
export function errorFromResponse(status: number, body: unknown): ApiError {
  const envelope =
    body && typeof body === "object" && "error" in body
      ? (body as { error: unknown }).error
      : undefined;
  if (envelope && typeof envelope === "object") {
    const { code, message, retryable, details } = envelope as Record<
      string,
      unknown
    >;
    return new ApiError({
      code: typeof code === "string" && code ? code : statusCode(status),
      message:
        typeof message === "string" && message
          ? message
          : defaultMessage(status),
      retryable:
        typeof retryable === "boolean" ? retryable : retryableStatus(status),
      status,
      details,
    });
  }
  return new ApiError({
    code: statusCode(status),
    message: defaultMessage(status),
    retryable: retryableStatus(status),
    status,
  });
}

function statusCode(status: number) {
  return (
    STATUS_CODES[status] ?? (status >= 500 ? "server_error" : "http_error")
  );
}

function defaultMessage(status: number) {
  if (status === 401) return "Sign in again to continue.";
  if (status === 403) return "You do not have access to this.";
  if (status === 404) return "Not found.";
  if (status === 429) return "Too many requests. Try again shortly.";
  if (status >= 500) return "Something went wrong. Try again.";
  return "The request could not be completed.";
}

/** Turns anything thrown into an ApiError, keeping an existing one as-is. */
export function normalizeError(error: unknown): ApiError {
  if (error instanceof ApiError) return error;
  if (isAbortError(error))
    return new ApiError({
      code: "aborted",
      message: "The request was cancelled.",
      retryable: true,
    });
  if (error instanceof TypeError)
    return new ApiError({
      code: "network_error",
      message: "No connection. Check your signal.",
      retryable: true,
    });
  return new ApiError({
    code: "unknown_error",
    message:
      error instanceof Error && error.message
        ? error.message
        : "Something went wrong. Try again.",
    retryable: false,
  });
}

export function isAbortError(error: unknown) {
  return (
    typeof error === "object" &&
    error !== null &&
    "name" in error &&
    (error as { name: unknown }).name === "AbortError"
  );
}

export function isApiError(error: unknown, code?: string): error is ApiError {
  return (
    error instanceof ApiError && (code === undefined || error.code === code)
  );
}

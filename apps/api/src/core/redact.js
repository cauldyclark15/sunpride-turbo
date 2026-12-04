/**
 * SP-0275: the Field app's `Redactor.mask` (apps/field-android/.../diagnostics/SafeDiagnostics.kt),
 * ported regex for regex. Telemetry runs every error message, stack frame and exit description
 * through it on the server too, in case a client sent something it should not have.
 */
const RULES = /** @type {Array<[RegExp, string]>} */ ([
  [/\bBearer\s+[^\s,;]+/gi, "Bearer [redacted]"],
  [
    /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?![A-Za-z0-9_-])/g,
    "[token]",
  ],
  [/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[email]"],
  [/(?<!\d)\+63[\s-]?\d[\d\s-]{7,12}\d/g, "[phone]"],
  [
    /(lat(?:itude)?|lng|lon(?:gitude)?)\s*[:=]\s*[-+]?\d+(?:\.\d+)?/gi,
    "$1=[coordinate]",
  ],
  [
    /(?<!\d)[-+]?\d{1,3}\.\d{4,}\s*[,/]\s*[-+]?\d{1,3}\.\d{4,}(?!\d)/g,
    "[coordinates]",
  ],
  [
    /(signature|sig|name|requestBody|payload)\s*[:=]\s*[^,;\n]+/gi,
    "$1=[redacted]",
  ],
  [
    /(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{64,}={0,2}(?![A-Za-z0-9+/])/g,
    "[encoded data]",
  ],
]);

/** Mask tokens, emails, phone numbers, coordinates and named values; a JSON-looking text is dropped whole.
 * @param {string} input */
export function mask(input) {
  if (input.includes("{") || input.includes("[")) return "[request body]";
  let text = input;
  for (const [re, to] of RULES) text = text.replace(re, to);
  return text;
}

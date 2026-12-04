/**
 * Privacy filter for anything telemetry sends. A TypeScript port of the Field
 * app's `Redactor.mask` (apps/field-android/.../diagnostics/SafeDiagnostics.kt):
 * keep the regexes in step with it.
 */
export const MAX_MESSAGE = 300;
export const MAX_FRAMES = 30;

const RULES: ReadonlyArray<readonly [RegExp, string]> = [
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
];

/** Same contract as the Kotlin Redactor: anything that looks like a body is dropped whole. */
export function mask(input: string): string {
  if (input.includes("{") || input.includes("[")) return "[request body]";
  let text = input;
  for (const [pattern, replacement] of RULES)
    text = text.replace(pattern, replacement);
  return text;
}

/** Redacted, length-capped error message. */
export function safeMessage(input: unknown): string {
  const text = typeof input === "string" ? input : String(input ?? "");
  return mask(text).slice(0, MAX_MESSAGE);
}

export type Frame = { fn: string; file: string; line?: number; col?: number };

const CHROME_FRAME = /^\s*at\s+(?:(.*?)\s+\()?(.*?):(\d+):(\d+)\)?\s*$/;
const FIREFOX_FRAME = /^\s*(.*?)@(.*?):(\d+):(\d+)\s*$/;

/**
 * Strips origin, query and per-build content hashes so the same code keeps
 * the same file name across deploys (`page-3f9a1c2b.js` -> `page.js`).
 */
export function normalizeFile(url: string): string {
  let file = url.replace(/^[a-z]+:\/\/[^/]+/i, "").replace(/[?#].*$/, "");
  file = file.replace(/^\/_next\/static\/chunks\//, "");
  file = file.replace(/[-.][0-9a-f]{8,}(?=\.js$)/i, "");
  return file || "unknown";
}

export function parseStack(stack: string | undefined): Frame[] {
  if (!stack) return [];
  const frames: Frame[] = [];
  for (const line of stack.split("\n")) {
    const match = CHROME_FRAME.exec(line) ?? FIREFOX_FRAME.exec(line);
    if (!match) continue;
    const [, fn, file, lineNo, col] = match;
    if (!file) continue;
    frames.push({
      fn: (fn ?? "").replace(/^async\s+/, "") || "<anonymous>",
      file: normalizeFile(file),
      line: Number(lineNo),
      col: Number(col),
    });
    if (frames.length >= MAX_FRAMES) break;
  }
  return frames;
}

/** Frames as sent: redacted text, at most 30. */
export function frameStrings(frames: readonly Frame[]): string[] {
  return frames
    .slice(0, MAX_FRAMES)
    .map((frame) =>
      mask(
        `${frame.fn} (${frame.file}${frame.line ? `:${frame.line}:${frame.col ?? 0}` : ""})`,
      ),
    );
}

/** Frames from our own bundle (not browser extensions or third-party scripts). */
function inApp(frame: Frame) {
  return (
    !/^(chrome|moz|safari(-web)?)-extension:/i.test(frame.file) &&
    !frame.file.includes("node_modules")
  );
}

/**
 * The text a signature hashes: app + error type + first 5 in-app frames as
 * `file:function` (no line numbers: they move with every minified build).
 * With no frames, the redacted message with digits blanked keeps errors apart.
 */
export function signatureSource(
  app: string,
  errorType: string,
  frames: readonly Frame[],
  message = "",
): string {
  const own = frames.filter(inApp).slice(0, 5);
  const parts = own.length
    ? own.map((frame) => `${frame.file}:${frame.fn}`)
    : [mask(message).replace(/\d+/g, "#").slice(0, 120)];
  return [app, errorType, ...parts].join("|");
}

/** First 16 hex of SHA-256 (WebCrypto); a stable FNV-1a fallback where WebCrypto is missing. */
export async function sha256Hex16(text: string): Promise<string> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (subtle) {
      const digest = await subtle.digest(
        "SHA-256",
        new TextEncoder().encode(text),
      );
      return Array.from(new Uint8Array(digest).slice(0, 8), (byte) =>
        byte.toString(16).padStart(2, "0"),
      ).join("");
    }
  } catch {
    // fall through
  }
  let a = 0x811c9dc5;
  let b = 0x01000193;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193) >>> 0;
    b = Math.imul(b ^ text.charCodeAt(text.length - 1 - i), 0x811c9dc5) >>> 0;
  }
  return a.toString(16).padStart(8, "0") + b.toString(16).padStart(8, "0");
}

export type ErrorDetails = {
  message: string;
  error_type: string;
  frames: string[];
  signature: string;
};

/** Turns anything thrown into the contract's error props (redacted). */
export async function describeError(
  app: string,
  error: unknown,
  fallbackType = "Error",
): Promise<ErrorDetails> {
  const isError =
    typeof error === "object" && error !== null && "message" in error;
  const errorType =
    (isError && typeof (error as Error).name === "string"
      ? (error as Error).name
      : "") ||
    (typeof error === "object" && error !== null
      ? (error.constructor?.name ?? fallbackType)
      : fallbackType);
  const rawMessage = isError ? (error as Error).message : String(error ?? "");
  const frames = parseStack(
    isError ? String((error as Error).stack ?? "") : undefined,
  );
  return {
    message: safeMessage(rawMessage),
    error_type: errorType.slice(0, 80),
    frames: frameStrings(frames),
    signature: await sha256Hex16(
      signatureSource(app, errorType, frames, rawMessage),
    ),
  };
}

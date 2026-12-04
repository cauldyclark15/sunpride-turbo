import { describe, expect, it } from "vitest";
import {
  describeError,
  mask,
  normalizeFile,
  parseStack,
  safeMessage,
  sha256Hex16,
  signatureSource,
} from "./redact";

describe("telemetry redactor (port of the Field app's Redactor.mask)", () => {
  it("masks the same things the Kotlin Redactor does", () => {
    expect(mask("auth Bearer abc.def-123 failed")).toBe(
      "auth Bearer [redacted] failed",
    );
    expect(mask("token eyJhbGciOi.eyJzdWIiOiIx.c2lnbmF0dXJl here")).toBe(
      "token [token] here",
    );
    expect(mask("mail juan.cruz@example.com now")).toBe("mail [email] now");
    expect(mask("call +63 917 123 4567 today")).toBe("call [phone] today");
    expect(mask("lat=14.5995 lng: 120.9842")).toBe(
      "lat=[coordinate] lng=[coordinate]",
    );
    expect(mask("at 14.59951, 120.98422 ok")).toBe("at [coordinates] ok");
    expect(mask("name=Juan Dela Cruz; next")).toBe("name=[redacted]; next");
    expect(mask(`blob ${"A".repeat(70)} end`)).toBe("blob [encoded data] end");
  });

  it("drops anything that looks like a request body", () => {
    expect(mask('failed {"name":"Juan"}')).toBe("[request body]");
    expect(mask("items [1,2]")).toBe("[request body]");
  });

  it("caps messages at 300 characters", () => {
    expect(safeMessage("x ".repeat(300))).toHaveLength(300);
  });
});

describe("stack frames and signatures", () => {
  const chromeStack = [
    "TypeError: Cannot read properties of undefined (reading 'id')",
    "    at CustomerEditor (https://sunpride.cauldnclark.com/_next/static/chunks/app/customers/page-3f9a1c2b7d4e.js:1:2345)",
    "    at renderWithHooks (https://sunpride.cauldnclark.com/_next/static/chunks/4bd1b696-1c2d3e4f5a6b.js:1:999)",
    "    at https://sunpride.cauldnclark.com/_next/static/chunks/main.js?v=2:3:4",
  ].join("\n");

  it("parses Chrome and Firefox frames and drops build hashes from file names", () => {
    const frames = parseStack(chromeStack);
    expect(frames).toHaveLength(3);
    expect(frames[0]).toMatchObject({
      fn: "CustomerEditor",
      file: "app/customers/page.js",
      line: 1,
      col: 2345,
    });
    expect(frames[2]!.file).toBe("main.js");
    expect(
      parseStack(
        "save@https://x.test/_next/static/chunks/a-0123456789ab.js:5:6",
      )[0],
    ).toMatchObject({
      fn: "save",
      file: "a.js",
    });
    expect(
      normalizeFile("https://h/_next/static/chunks/page.0a1b2c3d4e5f.js"),
    ).toBe("page.js");
  });

  it("gives the same signature when only line numbers change, different for another error type", async () => {
    const moved = chromeStack.replace(":1:2345", ":9:1");
    const a = await sha256Hex16(
      signatureSource("web", "TypeError", parseStack(chromeStack)),
    );
    const b = await sha256Hex16(
      signatureSource("web", "TypeError", parseStack(moved)),
    );
    const c = await sha256Hex16(
      signatureSource("web", "RangeError", parseStack(chromeStack)),
    );
    expect(a).toMatch(/^[0-9a-f]{16}$/);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
  });

  it("describes a thrown error with redacted message, at most 30 frames and a signature", async () => {
    const error = new TypeError("lookup for juan@example.com failed");
    error.stack = [
      "TypeError: x",
      ...Array.from(
        { length: 40 },
        (_, i) =>
          `    at f${i} (https://h/_next/static/chunks/a.js:${i + 1}:1)`,
      ),
    ].join("\n");
    const details = await describeError("web", error);
    expect(details.error_type).toBe("TypeError");
    expect(details.message).toBe("lookup for [email] failed");
    expect(details.frames).toHaveLength(30);
    expect(details.frames[0]).toBe("f0 (a.js:1:1)");
    expect(details.signature).toMatch(/^[0-9a-f]{16}$/);
  });
});

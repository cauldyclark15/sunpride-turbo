import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ApiError, actionErrorMessage } from "./errors";

const generic = "Could not finish. Check details, then try again.";
const root = new URL("../../../../api/src/", import.meta.url).pathname;
function files(dir: string, extension = /\.js$/): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name), extension)
      : extension.test(entry.name)
        ? [join(dir, entry.name)]
        : [],
  );
}
const factories: Record<string, [string, number]> = {
  invalid: ["invalid_request", 400],
  forbidden: ["forbidden", 403],
  notFound: ["not_found", 404],
  conflict: ["conflict", 409],
  rule: ["business_rule", 422],
};

describe("website refusal sweep (SP-0414)", () => {
  // Each source file has its own normal test budget. The sweep still reads
  // every file and checks every refusal, without one giant timed test.
  const web = new URL("../../components/", import.meta.url).pathname;
  it.each(files(web, /\.tsx$/).filter((path) => !path.includes(".test.")))(
    "keeps refused-read reasons in %s",
    (file) => {
      const hidden: string[] = [];
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
      );
      function visit(node: ts.Node) {
        const condition = ts.isIfStatement(node)
          ? node.expression
          : ts.isConditionalExpression(node)
            ? node.condition
            : undefined;
        const body = ts.isIfStatement(node)
          ? node.thenStatement
          : ts.isConditionalExpression(node)
            ? node.whenTrue
            : undefined;
        if (
          condition &&
          body &&
          /^\w+\.error$/.test(condition.getText(source))
        ) {
          const text = body.getText(source);
          if (
            /could not|unavailable|couldn.t|not be authorized/i.test(text) &&
            !/userMessage|actionErrorMessage|\.message|\.error\}/.test(text)
          )
            hidden.push(
              `${file}:${source.getLineAndCharacterOfPosition(node.pos).line + 1}`,
            );
        }
        ts.forEachChild(node, visit);
      }
      visit(source);
      expect(hidden).toEqual([]);
    },
  );

  const checked: string[] = [];
  it.each(files(root))("keeps authored domain refusals in %s", (file) => {
    const source = ts.createSourceFile(
      file,
      readFileSync(file, "utf8"),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node: ts.Node) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
        const factory = factories[node.expression.text];
        const message = node.arguments[0];
        if (factory && message && ts.isStringLiteralLike(message)) {
          const code = node.arguments[1];
          const error = new ApiError({
            code: code && ts.isStringLiteralLike(code) ? code.text : factory[0],
            status: factory[1],
            message: message.text,
          });
          checked.push(`${file}:${message.text}`);
          expect(error.userMessage, checked.at(-1)).not.toBe(generic);
        }
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  });
  it("retains the complete authored refusal inventory", () => {
    expect(checked.length).toBeGreaterThan(1500);
  });

  it.each([
    [
      400,
      "invalid_request",
      "Finish the linked trips first.",
      "Some linked trips are still open. Finish those trips, then close the week.",
    ],
    [
      409,
      "conflict",
      "This van has another open day.",
      "This van has another open day. Open that day and finish it before starting this load.",
    ],
    [
      422,
      "business_rule",
      "The approved quantity is greater than the stock at the depot.",
      "The approved quantity is greater than the stock at the depot. Check the details before trying again.",
    ],
    [
      403,
      "forbidden",
      "Another person must approve this request.",
      "Another person must approve this request. Check the details before trying again.",
    ],
    [
      409,
      "conflict",
      "This week is locked.",
      "This week is locked. Check the details before trying again.",
    ],
    [
      422,
      "invalid_request",
      "Select a person from the waiting list.",
      "Select a person from the waiting list.",
    ],
    [
      503,
      "ocr_unavailable",
      "Document reading is unavailable. Enter the details by hand.",
      "Document reading is unavailable. Enter the details by hand.",
    ],
  ] as const)(
    "keeps %s %s without a word-count cutoff",
    (status, code, message, expected) => {
      const error = new ApiError({ status, code, message });
      expect(error.userMessage).toBe(expected);
      expect(actionErrorMessage(error, "Not saved.")).toBe(expected);
      expect(error.message).toBe(message);
    },
  );

  it.each(["unknown_error", "server_error", "invalid_response", "internal"])(
    "does not trust %s even if it has a refusal status",
    (code) =>
      expect(
        new ApiError({
          code,
          status: 422,
          message: "A long explanation which is not a business refusal.",
        }).userMessage,
      ).toBe(generic),
  );
  it.each([
    "SQL schema missing at https://private.example",
    "TypeError: cannot read property on server",
    'payload {"password":"private"}',
    "Error at source.ts:12",
  ])("does not show diagnostics from a 422 envelope: %s", (message) => {
    expect(
      new ApiError({ code: "business_rule", status: 422, message }).userMessage,
    ).toBe(generic);
  });
  it("keeps local and transport fallbacks separate from refused commands", () => {
    expect(
      actionErrorMessage(
        new ApiError({ code: "unknown_error", message: "Unavailable" }),
        "The list could not load. Try again.",
      ),
    ).toBe("The list could not load. Try again.");
    expect(actionErrorMessage(new Error("local exception"), "Try again.")).toBe(
      "Try again.",
    );
    expect(
      actionErrorMessage(
        new ApiError({ code: "network_error", message: "offline" }),
        "Not saved.",
      ),
    ).toBe("No connection. Check your signal, then try again.");
  });
});

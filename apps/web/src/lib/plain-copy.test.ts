import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { GUIDE_GROUPS } from "../config/guides";
import { OWNER_PAGES } from "../config/navigation";

const root = fileURLToPath(new URL("../", import.meta.url));
const forbidden =
  /\b((?:un)?sync\w*|outbox|queue\w*|projection\w*|posting|versions?|device id|envelope|idempotenc\w*|SP-\d+)\b/i;
// Checked in every sentence, not only in labels: words staff reported seeing.
const jargon =
  /\b(canonical|selected scope|scope root|in scope|scoped|base units?|reconcil\w*|cutover|immutable|dedupe|adapter|replicas?|GeoJSON)\b/i;
const displayProps =
  /^(title|label|question|description|caption|hint|helper|detail|meta|emptyMessage|emptyTitle|emptyDescription|aria-label)$/;
function files(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? files(`${dir}${e.name}/`) : [`${dir}${e.name}`],
  );
}

describe("plain website words", () => {
  it("keeps menu and guide labels short", () => {
    for (const label of [
      ...OWNER_PAGES.map((p) => p.label),
      ...GUIDE_GROUPS.flatMap((g) => g.guides.map((p) => p.title)),
    ]) {
      expect(label.split(/\s+/).length, label).toBeLessThanOrEqual(3);
      expect(label).not.toMatch(forbidden);
    }
    for (const g of GUIDE_GROUPS)
      for (const guide of g.guides)
        expect(guide.line.split(/\s+/).length, guide.line).toBeLessThanOrEqual(
          8,
        );
  });

  it("does not put internal terms in screen labels or JSX text", () => {
    const failures: string[] = [];
    for (const file of files(`${root}components/`).filter(
      (p) =>
        p.endsWith(".tsx") && !p.includes(".test.") && !p.includes("/privacy/"),
    )) {
      const source = ts.createSourceFile(
        file,
        readFileSync(file, "utf8"),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TSX,
      );
      function check(node: ts.Node) {
        let value: string | undefined;
        if (ts.isJsxText(node)) value = node.getText(source);
        if (ts.isStringLiteral(node)) {
          const parent = node.parent;
          if (
            ts.isJsxAttribute(parent) &&
            displayProps.test(parent.name.getText(source))
          )
            value = node.text;
          if (
            ts.isPropertyAssignment(parent) &&
            displayProps.test(parent.name.getText(source))
          )
            value = node.text;
        }
        // Any spaced string or template piece can reach the screen.
        const prose =
          (ts.isStringLiteral(node) ||
            ts.isNoSubstitutionTemplateLiteral(node) ||
            ts.isTemplateHead(node) ||
            ts.isTemplateMiddle(node) ||
            ts.isTemplateTail(node)) &&
          node.text.includes(" ")
            ? node.text
            : ts.isJsxText(node)
              ? value
              : undefined;
        if (prose && jargon.test(prose)) value = prose;
        if (value && (forbidden.test(value) || jargon.test(value))) {
          const line =
            source.getLineAndCharacterOfPosition(node.getStart(source)).line +
            1;
          failures.push(
            `${file.slice(root.length)}:${line}: ${value.replace(/\s+/g, " ").trim()}`,
          );
        }
        ts.forEachChild(node, check);
      }
      check(source);
    }
    expect(failures).toEqual([]);
  });
});

import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  LEGACY_REDIRECTS,
  OPERATIONS_SECTIONS,
  WORKSPACE_SLUGS,
} from "./navigation";

/** SP-0426: a link on a page must open a page. Decide and Orders once pointed at addresses nobody built. */
const web = join(__dirname, "..");
const api = join(__dirname, "../../../api/src/domains");

const sources = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(tsx?|js)$/.test(entry.name) &&
      !/\.test\.|fixtures?[.-]/.test(entry.name)
      ? [path]
      : [];
  });

const staticPages = sources(join(web, "app"))
  .filter(
    (path) => /\/(page\.tsx|route\.ts)$/.test(path) && !path.includes("["),
  )
  .map(
    (path) =>
      path
        .slice(join(web, "app").length)
        .replace(/\/(page\.tsx|route\.ts)$/, "")
        .replace(/\/\([^)]+\)/g, "") || "/",
  );

const pages = new Set<string>([
  ...staticPages,
  ...WORKSPACE_SLUGS.map((slug) => `/${slug}`),
  ...Object.keys(LEGACY_REDIRECTS).map((slug) => `/${slug}`),
  // next.config redirects and pages served by another route shape.
  "/stores",
  "/stores/store",
  "/operations",
  ...OPERATIONS_SECTIONS.map((section) => `/operations/${section.id}`),
]);

const opens = (address: string) => {
  const path = address.split(/[?#]/)[0]!.replace(/(.)\/$/, "$1");
  if (pages.has(path)) return true;
  if (/^\/issues\/[^/]+$/.test(path)) return true;
  const [, first, second] = path.split("/");
  return first === "operations" && pages.has(`/operations/${second}`);
};

/** Addresses written as links: `href="/x"`, `link: "/x"`, `push("/x")`, and API `?query` page addresses. */
const written = (text: string) => [
  ...text.matchAll(
    /(?:href|Href|HREF|link|push|replace|workWith|talk|perDiem)\b\s*(?:[=:(?]\s*)\{?\s*["`](\/[^"`\s]*)["`]/g,
  ),
  ...text.matchAll(/`(\/[a-z][a-z/-]*(?:\$\{[^}]*\})?\?[^`]*)`/g),
];

const notPages = /^\/(api|docs|maps|samples|templates|refs|messages\/:)/;

describe("page links", () => {
  it("opens a real page from every link written in the website and its services", () => {
    const broken = [...sources(web), ...sources(api)].flatMap((file) =>
      written(readFileSync(file, "utf8"))
        .map((match) => match[1]!.replace(/\$\{[^}]*\}/g, "x"))
        .filter((address) => !notPages.test(address) && !opens(address))
        .map((address) => `${file.split("/apps/")[1]}: ${address}`),
    );
    expect(broken).toEqual([]);
  });

  it("catches an address that has no page", () => {
    for (const address of ["/setup", "/sales-targets", "/field-integrity"]) {
      expect(written(`<Link href="${address}">`)).toHaveLength(1);
      expect(opens(address)).toBe(false);
    }
  });
});

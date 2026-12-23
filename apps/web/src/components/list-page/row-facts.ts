/**
 * Test helper: one rendered shared-table row as "|Label: value|" text, so a test
 * can prove which record holds which value.
 */
export function rowFacts(html: string, key: string): string {
  const at = html.indexOf(`data-row-key="${key}"`);
  if (at < 0) throw new Error(`No row ${key}`);
  const row = html.slice(
    html.lastIndexOf("<li", at),
    html.indexOf("</li>", at),
  );
  return `${row
    .replace(/<!-- -->/g, "")
    .replace(/<span class="block[^>]*>([^<]*)<\/span>/g, "$1: ")
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/: \|/g, ": ")}|`;
}

/**
 * Route and endpoint templates: what telemetry records instead of real
 * addresses, so no record ids, names or search text leave the browser.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True for a path segment that is a record id (or anything user-made) rather than a fixed page name. */
export function isIdSegment(segment: string): boolean {
  if (!segment) return false;
  if (/^v\d{1,2}$/i.test(segment)) return false;
  return (
    UUID.test(segment) ||
    /^\d+$/.test(segment) ||
    /^[0-9a-f]{12,}$/i.test(segment) ||
    (/\d/.test(segment) && segment.length >= 6) ||
    segment.length > 40 ||
    /[@%~:+=,;\s]/.test(segment)
  );
}

/** Named route params where the app router names them (issues/[number]). */
const NAMED_PARAMS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^issues\/[^/]+$/, "issues/[number]"],
];

/** Query keys that only ever hold fixed tab/section names, never user data. */
const VIEW_KEYS = ["section", "tab", "view", "mode"] as const;

/**
 * `/customers/9c1e…?storeId=…&section=people` -> `customers/[id]?section=people`.
 * The root is `home`. View query keys are kept only when their value is a short slug.
 */
export function routeTemplate(pathname: string, search = ""): string {
  const segments = (pathname.split(/[?#]/)[0] ?? "")
    .split("/")
    .filter(Boolean)
    .map((segment) => {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        // keep raw
      }
      return isIdSegment(decoded) ? "[id]" : decoded.toLowerCase();
    });
  let path = segments.join("/") || "home";
  for (const [pattern, template] of NAMED_PARAMS)
    if (pattern.test(path) && path.endsWith("[id]")) path = template;
  const params = new URLSearchParams(
    search.startsWith("?") ? search : `?${search}`,
  );
  const views = VIEW_KEYS.flatMap((key) => {
    const value = params.get(key);
    return value && /^[a-z][a-z0-9_-]{0,31}$/i.test(value)
      ? [`${key}=${value.toLowerCase()}`]
      : [];
  });
  return views.length ? `${path}?${views.join("&")}` : path;
}

/** `GET /api/v1/customers/123?q=juan` -> `GET /api/v1/customers/:id` (no query values). */
export function endpointTemplate(method: string, path: string): string {
  const clean = (path.split(/[?#]/)[0] ?? "")
    .replace(/^[a-z]+:\/\/[^/]+/i, "")
    .split("/")
    .map((segment) => {
      let decoded = segment;
      try {
        decoded = decodeURIComponent(segment);
      } catch {
        // keep raw
      }
      return isIdSegment(decoded) ? ":id" : segment;
    })
    .join("/");
  return `${method.toUpperCase()} ${clean}`;
}

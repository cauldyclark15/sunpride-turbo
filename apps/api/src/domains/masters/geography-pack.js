import { promisify } from "node:util";
import { gzip } from "node:zlib";

const compress = promisify(gzip);

/** One statement gives a consistent geography snapshot and borrows the pool only
 * once, rather than queueing six reads during a busy sign-in/sync. CASE skips the
 * national barangay scan for legacy callers. No shared cache can hide corrections.
 * @param {any} db @param {boolean} complete */
export async function readGeographyPack(db, complete) {
  const [row] = await db`select
    (select release from ph_geography_releases order by created_at desc limit 1) as release,
    coalesce((select json_agg(r order by r.code) from
      (select code,name from ph_regions) r),'[]'::json) as regions,
    coalesce((select json_agg(p order by p.name) from
      (select code,name,region_code as "regionCode" from ph_provinces) p),'[]'::json) as provinces,
    coalesce((select json_agg(m order by m.name) from
      (select code,name,province_code as "provinceCode" from ph_municipalities) m),'[]'::json) as municipalities,
    coalesce((select json_agg(p order by p."municipalityCode",p.code) from
      (select municipality_code as "municipalityCode",postal_code as code,area from ph_postal_codes) p),'[]'::json) as "postalCodes",
    case when ${complete} then coalesce((select json_agg(b order by b."municipalityCode",b.name) from
      (select code,name,municipality_code as "municipalityCode" from ph_barangays) b),'[]'::json) else null end as barangays`;
  return {
    release: row.release ?? null,
    postalAreasVersion: 1,
    ...(complete ? { barangaysComplete: true, barangays: row.barangays } : {}),
    regions: row.regions,
    provinces: row.provinces,
    municipalities: row.municipalities,
    postalCodes: row.postalCodes,
  };
}

/** @param {Request} req */
function acceptsGzip(req) {
  const codings = (req.headers.get("accept-encoding") ?? "")
    .toLowerCase()
    .split(",")
    .map((value) => value.trim());
  // An explicit refusal takes precedence over a wildcard, including gzip;q=0.
  const coding =
    codings.find((value) => value.split(";")[0]?.trim() === "gzip") ??
    codings.find((value) => value.split(";")[0]?.trim() === "*");
  if (!coding) return false;
  const match =
    /^(?:gzip|\*)\s*(?:;\s*q=(0(?:\.\d{0,3})?|1(?:\.0{0,3})?))?$/.exec(coding);
  return Boolean(match && Number(match[1] ?? 1) > 0);
}

/** Geography is public reference data, but the route still authenticates every
 * request. Compress only these large packs, never replies containing credentials
 * or customer input. Async zlib keeps compression off the request event loop.
 * Read fresh rows on every request: office corrections need no cache invalidation.
 * @param {Request} req @param {unknown} pack */
export async function geographyPackResponse(req, pack) {
  const text = JSON.stringify(pack);
  const headers = new Headers({
    "content-type": "application/json; charset=utf-8",
    "cache-control": "private, no-store",
    vary: "Accept-Encoding",
  });
  if (!acceptsGzip(req)) return new Response(text, { headers });
  const body = await compress(text);
  headers.set("content-encoding", "gzip");
  return new Response(body, { headers });
}

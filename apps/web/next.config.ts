import { execSync } from "node:child_process";
import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

/** One id per build: the service worker names its caches after it. */
function buildVersion() {
  return `${buildCommit()}-${Date.now().toString(36)}`;
}

/**
 * The deployed git short sha. Container builds have no .git, so
 * deploy/k8s/build-images.sh passes the image tag as SP_BUILD_SHA.
 */
function buildCommit() {
  if (process.env.SP_BUILD_SHA) return process.env.SP_BUILD_SHA;
  let commit = "local";
  try {
    commit = execSync("git rev-parse --short=10 HEAD", {
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    // Not a git checkout and no SP_BUILD_SHA: "local".
  }
  return commit;
}

/**
 * The Bun API (BACKEND_V2 §3). Behind the tunnel `/api` and `/ws` never reach
 * Next; in local dev (or whenever API_ORIGIN is set) these rewrites forward
 * them so web and API share an origin and the `sp_session` cookie stays
 * same-site.
 */
export default function nextConfig(phase: string): NextConfig {
  const apiOrigin = process.env.API_ORIGIN || "http://127.0.0.1:4310";
  const proxyApi =
    phase === PHASE_DEVELOPMENT_SERVER || Boolean(process.env.API_ORIGIN);
  // Only public build metadata belongs in client bundles. Do not use Next's
  // unrestricted `env` option, which also inlines non-public configuration.
  process.env.NEXT_PUBLIC_SP_BUILD_ID = buildVersion();
  process.env.NEXT_PUBLIC_SP_COMMIT = buildCommit();
  return {
    devIndicators: false,
    experimental: {
      // Dev/lane API proxy (rewrites below). Next's default resets a request
      // after 30 s; requests should finish in seconds (WEB-037 made the target
      // cascade preview fast), so 60 s only covers slow exports on a busy lane.
      proxyTimeout: 60_000,
    },
    transpilePackages: ["@sunpride/ui", "@sunpride/customer-master"],
    async headers() {
      return [
        {
          // SP-0201: the published guides (PDFs) are rebuilt in place under the same name: always revalidate.
          source: "/docs/:path*",
          headers: [{ key: "Cache-Control", value: "no-cache" }],
        },
        {
          // The system flow page is updated in place: always revalidate.
          source: "/flow/:path*",
          headers: [{ key: "Cache-Control", value: "no-cache" }],
        },
        {
          // The PWA guide: the worker itself is never cached, so updates land.
          source: "/sw.js",
          headers: [
            {
              key: "Content-Type",
              value: "application/javascript; charset=utf-8",
            },
            {
              key: "Cache-Control",
              value: "no-cache, no-store, must-revalidate",
            },
            {
              key: "Content-Security-Policy",
              value: "default-src 'self'; script-src 'self'",
            },
          ],
        },
      ];
    },
    async redirects() {
      // Kick-off presentation: a static deck in public/kickoff, outside the sign-in gate.
      return [
        {
          source: "/kickoff",
          destination: "/kickoff/index.html",
          permanent: false,
        },
        // SP-0201: the old static guide site (public/guides) is retired; its address opens the Guides page.
        {
          source: "/guides/index.html",
          destination: "/guides",
          permanent: false,
        },
        // System flow diagrams: a static page in public/flow, outside the sign-in gate.
        { source: "/flow", destination: "/flow/index.html", permanent: false },
        // SP-0170: Stores became Customers (customer = store); old links keep working.
        { source: "/stores", destination: "/customers", permanent: false },
        {
          source: "/stores/store",
          destination: "/customers/customer",
          permanent: false,
        },
      ];
    },
    async rewrites() {
      if (!proxyApi) return [];
      return [
        { source: "/api/:path*", destination: `${apiOrigin}/api/:path*` },
        { source: "/ws", destination: `${apiOrigin}/ws` },
      ];
    },
  };
}

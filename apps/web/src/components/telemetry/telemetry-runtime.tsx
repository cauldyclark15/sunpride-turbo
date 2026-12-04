"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useReportWebVitals } from "next/web-vitals";
import { Suspense, useEffect, useRef } from "react";
import { startTelemetry, sweepForms } from "@/lib/telemetry/capture";
import { telemetry, track } from "@/lib/telemetry/client";
import { noteNavigation } from "@/lib/telemetry/forms";
import { routeTemplate } from "@/lib/telemetry/templates";

const VITALS = new Set(["LCP", "INP", "CLS", "TTFB"]);

type Metric = Parameters<Parameters<typeof useReportWebVitals>[0]>[0];

/** Stable reference: Next calls it once per metric per page (contract `perf`). */
function reportVital(metric: Metric) {
  if (!VITALS.has(metric.name)) return;
  track("perf", {
    metric: metric.name,
    value:
      metric.name === "CLS"
        ? Math.round(metric.value * 1000) / 1000
        : Math.round(metric.value),
  });
}

/** screen_view / screen_leave on every route change, as a route template (no ids, no query values). */
function RouteTracker() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? "";
  const first = useRef(true);
  useEffect(() => {
    try {
      const screen = routeTemplate(pathname ?? "/", search);
      const loadMs = first.current ? performance.now() : undefined;
      if (!first.current) noteNavigation("navigate");
      first.current = false;
      telemetry().setScreen(screen, loadMs);
      const timer = setTimeout(() => sweepForms("navigate"), 100);
      return () => clearTimeout(timer);
    } catch {
      return undefined;
    }
  }, [pathname, search]);
  return null;
}

/** Mounted once in the root layout: starts the website's first-party telemetry. */
export function TelemetryRuntime() {
  useEffect(() => startTelemetry(), []);
  useReportWebVitals(reportVital);
  return (
    <Suspense fallback={null}>
      <RouteTracker />
    </Suspense>
  );
}

"use client";
import { useSyncExternalStore } from "react";

function subscribe(notify: () => void) {
  window.addEventListener("popstate", notify);
  return () => window.removeEventListener("popstate", notify);
}
const snapshot = () => window.location.search;
const serverSnapshot = () => "";

export function useTableLocation() {
  return new URLSearchParams(
    useSyncExternalStore(subscribe, snapshot, serverSnapshot),
  );
}

export function setTableLocation(values: Record<string, string | null>) {
  const url = new URL(window.location.href);
  for (const [key, value] of Object.entries(values)) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  window.history.replaceState(window.history.state, "", url);
  window.dispatchEvent(new Event("popstate"));
}

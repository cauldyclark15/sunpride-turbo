"use client";
import { useApi } from "../lib/api";

/** The newest Field app the release job published (public /api/v1/apps/latest). */
export type LatestFieldRelease = {
  version_code: number;
  version_name: string;
  download_url: string;
};

const PLAY_JOIN =
  "https://play.google.com/apps/internaltest/4701513704454726563";

/** SP-0265: office staff can see the newest Field app version without asking the team. */
export function LatestFieldApp() {
  const result = useApi<LatestFieldRelease | { release: null }>(
    ["apps", "latest", "field"],
    "/api/v1/apps/latest?app=field",
  );
  const data = result.data;
  const latest = data && "version_name" in data ? data : null;
  return (
    <section
      className="grid gap-2 rounded-xl border border-border bg-surface p-5"
      aria-labelledby="latest-field-app"
    >
      <h2 id="latest-field-app" className="text-lg font-semibold">
        Latest Field app
      </h2>
      {result.error ? (
        <p className="text-sm">
          Could not load the latest version. Refresh to try again.
        </p>
      ) : !data ? (
        <p className="text-sm">Loading…</p>
      ) : !latest ? (
        <p className="text-sm">No version has been published yet.</p>
      ) : (
        <>
          <p
            className="text-2xl font-semibold"
            data-testid="latest-field-version"
          >
            {latest.version_name}
          </p>
          <p className="text-sm text-muted">
            To check a phone, open the Field app and go to Account. Under This
            phone, App version should read {latest.version_name}. If it is
            older, update it from the{" "}
            <a
              className="underline"
              href={PLAY_JOIN}
              target="_blank"
              rel="noreferrer"
            >
              Play Store
            </a>{" "}
            or install the{" "}
            <a
              className="underline"
              href={latest.download_url}
              target="_blank"
              rel="noreferrer"
            >
              direct download
            </a>
            .
          </p>
        </>
      )}
    </section>
  );
}

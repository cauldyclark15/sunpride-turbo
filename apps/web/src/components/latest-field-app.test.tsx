import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import { LatestFieldApp } from "./latest-field-app";

const state = vi.hoisted(() => ({
  result: {} as Record<string, unknown>,
  key: null as unknown,
  path: "",
}));
vi.mock("../lib/api", () => ({
  useApi: (key: unknown, path: string) => {
    state.key = key;
    state.path = path;
    return state.result;
  },
}));
beforeEach(() => {
  state.result = {};
});

it("shows the newest published version and where to check it on a phone", () => {
  state.result = {
    data: {
      version_code: 88,
      version_name: "1.0.0-beta.88",
      download_url: "https://drive.google.com/file/d/abc/view?usp=drivesdk",
    },
  };
  const html = renderToStaticMarkup(createElement(LatestFieldApp));
  expect(state.path).toBe("/api/v1/apps/latest?app=field");
  expect(html).toContain("Latest Field app");
  expect(html).toContain("1.0.0-beta.88");
  expect(html).toContain("App version should read 1.0.0-beta.88");
  expect(html).toContain(
    "https://drive.google.com/file/d/abc/view?usp=drivesdk",
  );
  expect(html).toContain("play.google.com/apps/internaltest/");
});

it("says so when nothing is published yet", () => {
  state.result = { data: { release: null } };
  expect(renderToStaticMarkup(createElement(LatestFieldApp))).toContain(
    "No version has been published yet.",
  );
});

it("shows loading and error states", () => {
  expect(renderToStaticMarkup(createElement(LatestFieldApp))).toContain(
    "Loading",
  );
  state.result = { error: new Error("x") };
  expect(renderToStaticMarkup(createElement(LatestFieldApp))).toContain(
    "Could not load the latest version.",
  );
});

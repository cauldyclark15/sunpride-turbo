import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { HowToTest, ProofContent } from "./how-to-test";
import type { IssueProof } from "./model";
vi.mock("./data", () => ({ useIssueCommand: () => vi.fn() }));
vi.mock("@heroui/react", () => ({
  Button: ({ children }: { children: React.ReactNode }) => (
    <button>{children}</button>
  ),
}));
const access = {
  canRead: true,
  canWrite: true,
  canTriage: false,
  canManage: false,
  maxVideoBytes: 75000000,
};
const proof: IssueProof = {
  id: "p",
  version: 2,
  current: true,
  author: "Our team",
  createdAt: 0,
  summary: "The issue now shows ordered test steps.",
  where: "Website",
  sign_in: "Office admin",
  before_you_start: ["Use sample records."],
  steps: ["Open Issues.", "Choose the sample issue."],
  expected: ["The instructions appear."],
  if_fails: "Send a picture and the time.",
  tested_on: "Laptop and phone width, 23 December 2026",
  not_shown: "Physical phone use is not shown.",
  files: [
    {
      _id: "a",
      name: "1 The instructions",
      fileName: "1 The instructions",
      fileType: "image/png",
      fileSize: 12,
      kind: "image",
      url: "/api/v1/issues/attachments/a/content",
    },
    {
      _id: "v",
      name: "2 Follow the steps",
      fileName: "2 Follow the steps",
      fileType: "video/mp4",
      fileSize: 20,
      kind: "video",
      url: "/api/v1/issues/attachments/v/content",
    },
  ],
};
it("renders public fields, ordered steps and media, inline video and one-click large views", () => {
  const html = renderToStaticMarkup(<ProofContent proof={proof} />);
  for (const value of [
    proof.summary,
    proof.sign_in,
    proof.tested_on,
    proof.not_shown,
    proof.if_fails,
    "Before you start",
    "What you should see for a Pass",
    "<ol",
    "<video",
    "controls=",
    "playsInline=",
    "<dialog",
    "Open large",
  ])
    expect(html).toContain(value);
  expect(html.indexOf("Open Issues.")).toBeLessThan(
    html.indexOf("Choose the sample issue."),
  );
  expect(html.indexOf("1 The instructions")).toBeLessThan(
    html.indexOf("2 Follow the steps"),
  );
  expect(html).not.toContain("internal");
  expect(html).not.toContain("verdict");
});
it("missing steps are a plain line, while human Pass/Fail stays available without an empty section", () => {
  const html = renderToStaticMarkup(<HowToTest issueId="i" access={access} />);
  expect(html).toContain("steps have not been added yet");
  expect(html).not.toContain('aria-label="How to test"');
  expect(html).toContain("Pass");
  expect(html).toContain("Fail — needs fix");
  expect(html).not.toContain("Save Pass");
});
it("an empty saved version is also a plain line and never blocks the review buttons", () => {
  const html = renderToStaticMarkup(
    <HowToTest
      proof={{ ...proof, steps: [], files: [] }}
      issueId="i"
      access={access}
    />,
  );
  expect(html).toContain("steps have not been added yet");
  expect(html).not.toContain('aria-label="How to test"');
  expect(html).toContain("Pass");
  expect(html).toContain("Fail — needs fix");
});

it("archived issues remain read-only and previous versions retain their original caption", () => {
  const html = renderToStaticMarkup(
    <HowToTest
      proof={{ ...proof, current: false, version: 1 }}
      issueId="i"
      access={{ ...access, canTriage: true }}
      archived
    />,
  );
  expect(html).toContain("Saved copy 1");
  expect(html).not.toMatch(/\bversions?\b/i);
  expect(html).toContain("1 The instructions");
  expect(html).not.toContain("Edit test steps and proof");
  expect(html).not.toContain("Fail — needs fix");
});

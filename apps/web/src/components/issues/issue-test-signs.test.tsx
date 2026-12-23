import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IssueTestSigns } from "./issue-test-signs";
import { TestHelpFilter } from "./test-help-filter";
import { matchesTestHelp, testHelpCounts } from "./test-help";

const samples = [
  {
    number: 1,
    hasTestSteps: true,
    screenshotCount: 0,
    recordingCount: 0,
    fileCount: 0,
    status: "for_retest" as const,
  },
  {
    number: 2,
    hasTestSteps: false,
    screenshotCount: 2,
    recordingCount: 0,
    fileCount: 0,
    status: "for_retest" as const,
  },
  {
    number: 3,
    hasTestSteps: false,
    screenshotCount: 0,
    recordingCount: 1,
    fileCount: 0,
    status: "draft" as const,
  },
  {
    number: 4,
    hasTestSteps: true,
    screenshotCount: 2,
    recordingCount: 1,
    fileCount: 1,
    status: "draft" as const,
  },
  {
    number: 5,
    hasTestSteps: false,
    screenshotCount: 0,
    recordingCount: 0,
    fileCount: 1,
    status: "for_retest" as const,
  },
  {
    number: 6,
    hasTestSteps: false,
    screenshotCount: 0,
    recordingCount: 0,
    fileCount: 0,
    status: "for_retest" as const,
  },
];
describe("issue test signs", () => {
  it.each([
    [0, ["Guide"]],
    [1, ["Screenshots 2"]],
    [2, ["Recording 1"]],
    [3, ["Guide", "Screenshots 2", "Recording 1", "Files 1"]],
    [4, ["Files 1"]],
    [5, ["No guide yet"]],
  ])(
    "shows only the correct words and icons for sample %s",
    (index, labels) => {
      const issue = samples[index as number]!;
      const html = renderToStaticMarkup(<IssueTestSigns issue={issue} />);
      const words = [...html.matchAll(/<a [^>]*>(.*?)<\/a>/g)].map((m) =>
        m[1]!.replace(/<[^>]*>/g, ""),
      );
      expect(words).toEqual(labels);
      expect(html.match(/<svg /g)).toHaveLength((labels as string[]).length);
      expect(
        html.match(
          new RegExp(`href="/issues/${issue.number}#how-to-test"`, "g"),
        ),
      ).toHaveLength((labels as string[]).length);
      expect(html).not.toMatch(/Steps added|Proof attached/);
      expect(html).toContain("flex-wrap");
    },
  );
  it("counts all choices before filtering, and ready means For retest with steps", () => {
    const counts = testHelpCounts(samples);
    expect(counts).toEqual({
      ready: 1,
      guide: 2,
      screenshots: 2,
      recording: 2,
      no_guide: 4,
    });
    expect(
      samples.filter((i) => matchesTestHelp(i, "ready")).map((i) => i.number),
    ).toEqual([1]);
    expect(
      samples
        .filter((i) => matchesTestHelp(i, "no_guide"))
        .map((i) => i.number),
    ).toEqual([2, 3, 5, 6]);
    const html = renderToStaticMarkup(
      <TestHelpFilter value="" counts={counts} onChange={() => {}} />,
    );
    for (const label of [
      "Ready to test (1)",
      "Has guide (2)",
      "Has screenshots (2)",
      "Has recording (2)",
      "No guide yet (4)",
    ])
      expect(html).toContain(label);
    expect(html).not.toContain("Proof attached");
  });
});

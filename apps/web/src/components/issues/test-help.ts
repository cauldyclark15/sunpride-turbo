import type { Issue } from "./model";

export const TEST_HELP_OPTIONS = [
  ["ready", "Ready to test"],
  ["guide", "Has guide"],
  ["screenshots", "Has screenshots"],
  ["recording", "Has recording"],
  ["no_guide", "No guide yet"],
] as const;
export type TestHelpFilter = (typeof TEST_HELP_OPTIONS)[number][0];
export type TestHelpCounts = Record<TestHelpFilter, number>;
type HelpIssue = Pick<
  Issue,
  "status" | "hasTestSteps" | "screenshotCount" | "recordingCount"
>;
export function matchesTestHelp(issue: HelpIssue, filter: string) {
  switch (filter) {
    case "ready":
      return issue.status === "for_retest" && Boolean(issue.hasTestSteps);
    case "guide":
      return Boolean(issue.hasTestSteps);
    case "screenshots":
      return (issue.screenshotCount ?? 0) > 0;
    case "recording":
      return (issue.recordingCount ?? 0) > 0;
    case "no_guide":
      return !issue.hasTestSteps;
    default:
      return true;
  }
}
export function testHelpCounts(issues: HelpIssue[]): TestHelpCounts {
  return Object.fromEntries(
    TEST_HELP_OPTIONS.map(([key]) => [
      key,
      issues.filter((i) => matchesTestHelp(i, key)).length,
    ]),
  ) as TestHelpCounts;
}

import { TEST_HELP_OPTIONS, type TestHelpCounts } from "./test-help";

export function TestHelpFilter({
  value,
  counts,
  onChange,
}: {
  value: string;
  counts?: TestHelpCounts;
  onChange: (value: string) => void;
}) {
  return (
    <select
      aria-label="Filter test help"
      className="min-w-0 max-w-full"
      value={value}
      onChange={(e) => onChange(e.target.value)}
    >
      <option value="">All test help</option>
      {TEST_HELP_OPTIONS.map(([key, label]) => (
        <option key={key} value={key}>
          {label} ({counts?.[key] ?? "…"})
        </option>
      ))}
    </select>
  );
}

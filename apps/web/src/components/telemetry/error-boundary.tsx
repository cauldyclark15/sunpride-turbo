"use client";

import { usePathname } from "next/navigation";
import { Component, type ReactNode } from "react";
import { reportError } from "@/lib/telemetry/client";

/** Next's own control-flow throws (redirect, notFound) pass through to Next. */
export function isNextControlError(error: unknown) {
  const digest =
    typeof error === "object" && error !== null && "digest" in error
      ? String((error as { digest: unknown }).digest)
      : "";
  return digest.startsWith("NEXT_");
}

type Props = { resetKey: string; children: ReactNode };
type State = { failed: boolean; key: string };

/**
 * Page-level boundary under the dashboard shell: a crashing page is reported
 * (`error`, kind react_boundary, fatal) and replaced by a calm message while
 * the sidebar keeps working. Moving to another page clears it.
 */
export class TelemetryErrorBoundary extends Component<Props, State> {
  state: State = { failed: false, key: this.props.resetKey };

  static getDerivedStateFromError(error: unknown): Partial<State> {
    if (isNextControlError(error)) throw error;
    return { failed: true };
  }

  static getDerivedStateFromProps(
    props: Props,
    state: State,
  ): Partial<State> | null {
    return props.resetKey !== state.key
      ? { failed: false, key: props.resetKey }
      : null;
  }

  componentDidCatch(error: unknown) {
    if (isNextControlError(error)) return;
    reportError("react_boundary", error, { fatal: true });
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div
        role="alert"
        className="m-4 rounded-2xl border border-border bg-surface p-5 text-sm"
      >
        <p className="font-medium text-foreground">
          This page stopped working.
        </p>
        <p className="mt-1 text-muted">
          The problem was reported. Try again, or open another page.
        </p>
        <button
          type="button"
          className="mt-3 h-10 rounded-[10px] border border-border bg-surface px-4 font-medium"
          onClick={() => this.setState({ failed: false })}
        >
          Try again
        </button>
      </div>
    );
  }
}

/** The dashboard layout's boundary, reset on every route change. */
export function PageErrorBoundary({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  return (
    <TelemetryErrorBoundary resetKey={pathname}>
      {children}
    </TelemetryErrorBoundary>
  );
}

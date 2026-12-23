import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ApiError } from "../lib/api/errors";
import { PanelErrorBoundary } from "./panel-error-boundary";
import { ListPageFailure } from "./list-page/list-page";

describe("isolated Sales Force panel failures", () => {
  it("keeps a refused read's reason even when the caller supplies a generic failure view", () => {
    const panel = new PanelErrorBoundary({
      label: "Sample refusal",
      children: createElement("p", null, "Old rows"),
      failure: () => createElement("p", null, "Generic failure"),
    });
    panel.state = {
      ...panel.state,
      ...PanelErrorBoundary.getDerivedStateFromError(
        new ApiError({
          code: "business_rule",
          status: 422,
          message: "Finish the linked trips first.",
        }),
      ),
    };
    const html = renderToStaticMarkup(panel.render());
    expect(html).toContain("Finish the linked trips first.");
    expect(html).not.toContain("Generic failure");
    expect(html).not.toContain("Old rows");
  });
  it("uses the shared table failure and retries without keeping the refused table", () => {
    let retry: (() => void) | undefined;
    const panel = new PanelErrorBoundary({
      label: "People",
      children: createElement("p", null, "People rows"),
      failure: (next) => {
        retry = next;
        return createElement(ListPageFailure, {
          noun: "people",
          onRetry: next,
        });
      },
    });
    panel.state = { failed: true, retry: 0 };
    const markup = renderToStaticMarkup(panel.render());
    expect(markup).toContain("Could not load people. Try again.");
    expect(markup).not.toContain("People rows");
    panel.setState = (update) => {
      panel.state =
        typeof update === "function"
          ? { ...panel.state, ...update(panel.state, panel.props) }
          : { ...panel.state, ...update };
    };
    retry!();
    expect(panel.state).toEqual({ failed: false, retry: 1 });
    expect(renderToStaticMarkup(panel.render())).toContain("People rows");
  });
  it("replaces only the failing panel with an inline alert and Retry remount", () => {
    const left = new PanelErrorBoundary({
      label: "Coverage plan",
      children: createElement("p", null, "Plan content"),
    });
    const right = new PanelErrorBoundary({
      label: "Outlet editor",
      children: createElement("p", null, "Outlet content"),
    });
    left.state = {
      ...left.state,
      ...PanelErrorBoundary.getDerivedStateFromError(),
    };
    const markup = renderToStaticMarkup(
      createElement("main", null, left.render(), right.render()),
    );
    expect(markup).toContain("Something went wrong");
    expect(markup).toContain("Try again");
    expect(markup).toContain("Outlet content");
    expect(markup).not.toContain("Plan content");
    left.setState = (updater) => {
      left.state =
        typeof updater === "function"
          ? { ...left.state, ...updater(left.state, left.props) }
          : { ...left.state, ...updater };
    };
    const alert = left.render() as React.ReactElement<{
      children: React.ReactNode;
    }>;
    const button = (
      alert.props.children as React.ReactElement[]
    )[1] as React.ReactElement<{ onClick: () => void }>;
    button.props.onClick();
    const recovered = renderToStaticMarkup(
      createElement("main", null, left.render(), right.render()),
    );
    expect(recovered).toContain("Plan content");
    expect(recovered).toContain("Outlet content");
    expect(left.state.retry).toBe(1);
  });
});

"use client";

import { useEffect, useRef, useState } from "react";

export type HorizontalScrollState = {
  left: number;
  width: number;
  position: number;
  maximum: number;
};

/** Keep the control at the viewport edge, including for tables whose own
 * scrollbar is below the visible rows. Native scrolling remains available. */
export function watchHorizontalScroll(
  root: HTMLElement,
  publish: (state: HorizontalScrollState | null) => void,
) {
  let source: HTMLElement | null = null;
  let preferred: HTMLElement | null = null;
  let frame = 0;
  const observed = new Set<Element>();
  const resize = new ResizeObserver(schedule);

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = 0;
    const viewport = root.getBoundingClientRect();
    const elements = [root, ...root.querySelectorAll<HTMLElement>("*")];
    const candidates = elements.filter((element) => {
      if (element.clientWidth === 0) return false;
      if (element.scrollWidth <= element.clientWidth + 1) return false;
      if (!/^(auto|scroll)$/.test(getComputedStyle(element).overflowX))
        return false;
      const rect = element.getBoundingClientRect();
      return (
        rect.bottom > viewport.top &&
        rect.top < viewport.bottom &&
        rect.right > viewport.left &&
        rect.left < viewport.right
      );
    });
    // Use the page unless the person engages a nested scrollable section.
    source =
      (preferred && candidates.includes(preferred) ? preferred : null) ??
      candidates[0] ??
      null;

    // Watch content as well as the frame: rows can grow without a window resize.
    const next = new Set<Element>([
      root,
      ...elements.filter((element) => element.parentElement === root),
      ...candidates.flatMap((element) => [element, ...element.children]),
    ]);
    for (const element of observed) {
      if (!next.has(element)) {
        resize.unobserve(element);
        observed.delete(element);
      }
    }
    for (const element of next) {
      if (!observed.has(element)) {
        resize.observe(element);
        observed.add(element);
      }
    }
    publish(
      source
        ? {
            left: viewport.left,
            width: root.clientWidth,
            position: source.scrollLeft,
            maximum: source.scrollWidth - source.clientWidth,
          }
        : null,
    );
  }

  function prefer(event: Event) {
    if (!(event.target instanceof Element)) return;
    if (event.target.closest("[data-workspace-horizontal-scroll]")) return;
    let element: Element | null = event.target;
    while (element && root.contains(element)) {
      if (
        element instanceof HTMLElement &&
        element.scrollWidth > element.clientWidth + 1 &&
        /^(auto|scroll)$/.test(getComputedStyle(element).overflowX)
      ) {
        preferred = element;
        break;
      }
      element = element.parentElement;
    }
    schedule();
  }

  const mutation = new MutationObserver(schedule);
  mutation.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden"],
  });
  root.addEventListener("scroll", schedule, true);
  root.addEventListener("pointerdown", prefer);
  root.addEventListener("focusin", prefer);
  window.addEventListener("resize", schedule);
  schedule();

  return {
    scrollTo(position: number) {
      if (!source) return;
      source.scrollLeft = Math.max(
        0,
        Math.min(source.scrollWidth - source.clientWidth, position),
      );
      schedule();
    },
    dispose() {
      cancelAnimationFrame(frame);
      resize.disconnect();
      mutation.disconnect();
      root.removeEventListener("scroll", schedule, true);
      root.removeEventListener("pointerdown", prefer);
      root.removeEventListener("focusin", prefer);
      window.removeEventListener("resize", schedule);
    },
  };
}

export function WorkspaceHorizontalScroll() {
  const [state, setState] = useState<HorizontalScrollState | null>(null);
  const control = useRef<ReturnType<typeof watchHorizontalScroll> | null>(null);
  useEffect(() => {
    const root = document.getElementById("workspace-scroll");
    if (!root) return;
    const watcher = watchHorizontalScroll(root, setState);
    control.current = watcher;
    return () => {
      watcher.dispose();
      control.current = null;
    };
  }, []);

  if (!state) return null;
  const move = (position: number) => control.current?.scrollTo(position);
  return (
    <>
      {/* The last row/action must be able to clear the fixed control. */}
      <div className="h-12" aria-hidden="true" />
      <div
        role="group"
        data-workspace-horizontal-scroll=""
        aria-label="Horizontal scrolling"
        className="fixed bottom-0 z-30 flex h-12 items-center gap-2 border-t border-border bg-surface px-3 max-lg:bottom-[var(--phone-tabbar-height,0px)] print:hidden"
        style={{ left: state.left, width: state.width }}
      >
        <span className="hidden shrink-0 text-xs text-muted sm:block">
          Scroll sideways
        </span>
        <button
          type="button"
          aria-label="Scroll left"
          disabled={state.position <= 0}
          onClick={() => move(state.position - state.width * 0.75)}
          className="h-10 w-10 shrink-0 rounded-lg border border-border text-lg disabled:opacity-40"
        >
          ←
        </button>
        <input
          type="range"
          aria-label="Scroll content left and right"
          min={0}
          max={state.maximum}
          step={1}
          value={state.position}
          onChange={(event) => move(Number(event.target.value))}
          className="h-10 min-w-0 flex-1 cursor-ew-resize accent-foreground"
        />
        <button
          type="button"
          aria-label="Scroll right"
          disabled={state.position >= state.maximum - 1}
          onClick={() => move(state.position + state.width * 0.75)}
          className="h-10 w-10 shrink-0 rounded-lg border border-border text-lg disabled:opacity-40"
        >
          →
        </button>
      </div>
    </>
  );
}

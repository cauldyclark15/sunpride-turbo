"use client";

import { useEffect, useRef, useState } from "react";

export type HorizontalScrollState = {
  left: number;
  width: number;
  position: number;
  maximum: number;
  sourceId: number;
  sources: { id: number; label: string }[];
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
  const ids = new WeakMap<HTMLElement, number>();
  let nextId = 0;
  let candidates: HTMLElement[] = [];
  const resize = new ResizeObserver(schedule);

  function id(element: HTMLElement) {
    if (!ids.has(element)) ids.set(element, nextId++);
    return ids.get(element)!;
  }

  function label(element: HTMLElement, index: number) {
    if (element === root) return "Page";
    const named = element.hasAttribute("aria-label")
      ? element
      : element.querySelector("table[aria-label], [role='table'][aria-label]");
    return named?.getAttribute("aria-label") || `Section ${index + 1}`;
  }

  const businessContent =
    "table, [role='table'], [role='grid'], [role='treegrid'], ul, ol, [role='list'], form";
  const actions = "button, a[href], input, select, textarea";
  const excluded =
    "[aria-hidden='true'], [role='img'], [role='progressbar'], .leaflet-container, .gm-style";

  // Rounded lists, forms and action bars also use hidden overflow. Their
  // scrollWidth does not propagate to the page, so scanning only the page and
  // direct table wrappers misses clipped business content entirely. Ellipsized
  // cells and decorative/map internals are not full-content scroll regions.
  function isScrollSource(element: HTMLElement, style: CSSStyleDeclaration) {
    if (element.closest(excluded)) return false;
    return (
      /^(auto|scroll)$/.test(style.overflowX) ||
      (style.overflowX === "hidden" &&
        style.textOverflow !== "ellipsis" &&
        (element === root ||
          element.matches(businessContent) ||
          Boolean(element.querySelector(businessContent)) ||
          Boolean(element.querySelector(actions))))
    );
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }

  function update() {
    frame = 0;
    const viewport = root.getBoundingClientRect();
    const elements = [root, ...root.querySelectorAll<HTMLElement>("*")];
    const scrollable = elements.filter((element) => {
      if (element.closest("[data-workspace-horizontal-scroll]")) return false;
      const style = getComputedStyle(element);
      return (
        isScrollSource(element, style) &&
        style.visibility !== "hidden" &&
        style.visibility !== "collapse"
      );
    });
    // A table below the fold still makes this a wide page. Do not wait for its
    // rows to enter the viewport before offering a way to reach its last column.
    candidates = scrollable.filter(
      (element) =>
        element.clientWidth > 0 &&
        element.scrollWidth > element.clientWidth + 1,
    );
    source =
      (preferred && candidates.includes(preferred) ? preferred : null) ??
      candidates.find((element) => {
        const rect = element.getBoundingClientRect();
        return rect.bottom > viewport.top && rect.top < window.innerHeight;
      }) ??
      candidates[0] ??
      null;

    // Observe even currently fitting scrollers: fonts/images can grow their
    // children without a DOM mutation or a window resize.
    const next = new Set<Element>([
      root,
      ...elements.filter((element) => element.parentElement === root),
      ...scrollable.flatMap((element) => [element, ...element.children]),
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
            sourceId: id(source),
            sources: candidates.map((element, index) => ({
              id: id(element),
              label: label(element, index),
            })),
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
        isScrollSource(element, getComputedStyle(element))
      ) {
        preferred = element;
        break;
      }
      element = element.parentElement;
    }
    schedule();
  }

  function onScroll(event: Event) {
    // Trackpad/native scrollbar movement should select that section too.
    if (
      event.target !== root &&
      candidates.includes(event.target as HTMLElement)
    )
      preferred = event.target as HTMLElement;
    schedule();
  }

  const mutation = new MutationObserver(schedule);
  mutation.observe(root, {
    subtree: true,
    childList: true,
    characterData: true,
    attributes: true,
    attributeFilter: ["class", "style", "hidden", "open", "aria-hidden"],
  });
  root.addEventListener("scroll", onScroll, true);
  root.addEventListener("pointerdown", prefer);
  root.addEventListener("focusin", prefer);
  window.addEventListener("resize", schedule);
  schedule();

  function reveal(element: HTMLElement) {
    if (element !== root)
      element.scrollIntoView({ block: "nearest", inline: "nearest" });
  }

  return {
    select(sourceId: number) {
      const element = candidates.find(
        (candidate) => id(candidate) === sourceId,
      );
      if (!element) return;
      preferred = element;
      source = element;
      reveal(element);
      schedule();
    },
    scrollTo(position: number) {
      if (!source) return;
      preferred = source;
      reveal(source);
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
      root.removeEventListener("scroll", onScroll, true);
      root.removeEventListener("pointerdown", prefer);
      root.removeEventListener("focusin", prefer);
      window.removeEventListener("resize", schedule);
    },
  };
}

export function WorkspaceHorizontalScroll({
  rootId = "workspace-scroll",
}: {
  rootId?: string;
}) {
  const [state, setState] = useState<HorizontalScrollState | null>(null);
  const control = useRef<ReturnType<typeof watchHorizontalScroll> | null>(null);
  useEffect(() => {
    const root = document.getElementById(rootId);
    if (!root) return;
    const watcher = watchHorizontalScroll(root, setState);
    control.current = watcher;
    return () => {
      watcher.dispose();
      control.current = null;
    };
  }, [rootId]);

  if (!state) return null;
  const move = (position: number) => control.current?.scrollTo(position);
  return (
    <>
      {/* The last row/action must be able to clear the fixed control. */}
      <div
        className="h-[calc(4rem+env(safe-area-inset-bottom))]"
        aria-hidden="true"
      />
      <div
        role="group"
        data-workspace-horizontal-scroll=""
        aria-label="Horizontal scrolling"
        className="fixed bottom-0 z-30 flex min-h-12 items-center gap-2 border-t border-border bg-surface px-3 pb-[env(safe-area-inset-bottom)] text-foreground [&_select]:text-foreground max-lg:bottom-[calc(var(--phone-tabbar-height,0px)+1px)] print:hidden"
        style={{ left: state.left, width: state.width }}
      >
        {state.sources.length > 1 ? (
          <select
            aria-label="Section to scroll sideways"
            value={state.sourceId}
            onChange={(event) =>
              control.current?.select(Number(event.target.value))
            }
            className="h-10 w-28 min-w-0 shrink-0 rounded-lg border border-border bg-surface px-2 text-xs sm:w-48"
          >
            {state.sources.map((source) => (
              <option key={source.id} value={source.id}>
                {source.label}
              </option>
            ))}
          </select>
        ) : (
          <span className="hidden shrink-0 text-xs text-muted sm:block">
            Scroll sideways
          </span>
        )}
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

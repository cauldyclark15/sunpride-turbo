import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchHorizontalScroll } from "./workspace-horizontal-scroll";

/** Geometry boundary only; real scrolling/controls are also exercised in Chrome. */
class ScrollElement {
  clientWidth = 800;
  scrollWidth = 800;
  scrollLeft = 0;
  visibility = "visible";
  name: string | null = null;
  role: string | null = null;
  tag = "div";
  table: ScrollElement | null = null;
  businessContent: ScrollElement | null = null;
  action: ScrollElement | null = null;
  textOverflow = "clip";
  ignored = false;
  matches(selector: string) {
    return selector
      .split(", ")
      .some((part) =>
        part.startsWith("[role=")
          ? part === `[role='${this.role}']`
          : part === this.tag,
      );
  }
  scrollIntoView = vi.fn();
  hasAttribute(name: string) {
    return name === "aria-label" && this.name !== null;
  }
  getAttribute(name: string) {
    if (name === "role") return this.role;
    return name === "aria-label" ? this.name : null;
  }
  querySelector(selector: string) {
    if (selector === ":scope > table, :scope > [role='table']")
      return this.table;
    if (selector.startsWith("table, "))
      return this.table ?? this.businessContent;
    if (selector.startsWith("button, ")) return this.action;
    return null;
  }
  overflowX = "auto";
  top = 0;
  bottom = 700;
  parentElement: ScrollElement | null = null;
  children: ScrollElement[] = [];
  isControl = false;
  listeners = new Map<string, EventListener>();
  addEventListener = vi.fn((name: string, callback: EventListener) => {
    this.listeners.set(name, callback);
  });
  removeEventListener = vi.fn();
  getBoundingClientRect() {
    return { top: this.top, bottom: this.bottom, left: 260, right: 1060 };
  }
  querySelectorAll(): ScrollElement[] {
    return this.children.flatMap((child) => [
      child,
      ...child.querySelectorAll(),
    ]);
  }
  contains(element: ScrollElement): boolean {
    return element === this || this.querySelectorAll().includes(element);
  }
  closest(selector: string): ScrollElement | null {
    if (selector === "[data-workspace-horizontal-scroll]")
      return this.isControl ? this : null;
    return this.ignored || this.parentElement?.closest(selector) ? this : null;
  }
  append(child: ScrollElement) {
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  element() {
    return this as unknown as HTMLElement;
  }
  event(name: string, target: ScrollElement = this) {
    this.listeners.get(name)?.({ target } as unknown as Event);
  }
}

describe("workspace horizontal scrolling", () => {
  let queued: FrameRequestCallback | null;
  let resizeCallback: () => void;
  let mutationCallback: () => void;
  const disconnectResize = vi.fn();
  const observeResize = vi.fn();
  const disconnectMutation = vi.fn();
  const windowRemove = vi.fn();
  const mutationObserve = vi.fn();
  const flush = () => {
    const callback = queued;
    queued = null;
    callback?.(0);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    queued = null;
    vi.stubGlobal("Element", ScrollElement);
    vi.stubGlobal("HTMLElement", ScrollElement);
    vi.stubGlobal("getComputedStyle", (element: ScrollElement) => ({
      overflowX: element.overflowX,
      visibility: element.visibility,
      textOverflow: element.textOverflow,
    }));
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      queued = callback;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {
      queued = null;
    });
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(callback: () => void) {
          resizeCallback = callback;
        }
        observe = observeResize;
        unobserve = vi.fn();
        disconnect = disconnectResize;
      },
    );
    vi.stubGlobal(
      "MutationObserver",
      class {
        constructor(callback: () => void) {
          mutationCallback = callback;
        }
        observe = mutationObserve;
        disconnect = disconnectMutation;
      },
    );
    vi.stubGlobal("window", {
      innerHeight: 700,
      addEventListener: vi.fn(),
      removeEventListener: windowRemove,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("hides the control when content fits and ignores decorative or hidden overflow", () => {
    const root = new ScrollElement();
    const clipped = root.append(new ScrollElement());
    clipped.scrollWidth = 1400;
    clipped.overflowX = "hidden";
    const hidden = root.append(new ScrollElement());
    hidden.scrollWidth = 1400;
    hidden.visibility = "hidden";
    const collapsed = root.append(new ScrollElement());
    collapsed.scrollWidth = 1400;
    collapsed.clientWidth = 0;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(null);
    watcher.dispose();
  });

  it.each(["page", "grid list", "table wrapper"])(
    "offers both directions for clipped business content: %s",
    (kind) => {
      const root = new ScrollElement();
      const clipped = kind === "page" ? root : root.append(new ScrollElement());
      clipped.overflowX = "hidden";
      clipped.scrollWidth = 1800;
      if (kind === "grid list") clipped.role = "table";
      if (kind === "table wrapper") clipped.table = new ScrollElement();
      const publish = vi.fn();
      const watcher = watchHorizontalScroll(root.element(), publish);
      flush();
      expect(publish).toHaveBeenLastCalledWith(
        expect.objectContaining({ maximum: 1000 }),
      );
      watcher.scrollTo(1000);
      expect(clipped.scrollLeft).toBe(1000);
      watcher.scrollTo(0);
      expect(clipped.scrollLeft).toBe(0);
      watcher.dispose();
    },
  );

  it.each(["ul", "ol", "form", "list", "grid", "treegrid", "nested table"])(
    "reaches the last action in a clipped business region: %s",
    (kind) => {
      const root = new ScrollElement();
      const clipped = root.append(new ScrollElement());
      clipped.overflowX = "hidden";
      clipped.scrollWidth = 1600;
      if (["ul", "ol", "form"].includes(kind)) clipped.tag = kind;
      else if (kind === "nested table")
        clipped.businessContent = new ScrollElement();
      else clipped.role = kind;
      const action = clipped.append(new ScrollElement());
      action.overflowX = "visible";
      const publish = vi.fn();
      const watcher = watchHorizontalScroll(root.element(), publish);
      flush();
      expect(publish).toHaveBeenLastCalledWith(
        expect.objectContaining({ maximum: 800 }),
      );
      root.event("focusin", action);
      flush();
      watcher.scrollTo(800);
      expect(clipped.scrollLeft).toBe(800);
      watcher.scrollTo(0);
      expect(clipped.scrollLeft).toBe(0);
      expect(root.scrollLeft).toBe(0);
      watcher.dispose();
    },
  );

  it("does not turn map internals or aria-hidden business-shaped decorations into sources", () => {
    const root = new ScrollElement();
    const ignored = root.append(new ScrollElement());
    ignored.ignored = true;
    const mapList = ignored.append(new ScrollElement());
    mapList.tag = "form";
    mapList.scrollWidth = 1800;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(null);
    watcher.dispose();
  });

  it("reaches clipped action bars but not deliberately ellipsized cells with links", () => {
    const root = new ScrollElement();
    const toolbar = root.append(new ScrollElement());
    toolbar.overflowX = "hidden";
    toolbar.action = new ScrollElement();
    toolbar.scrollWidth = 1600;
    const cell = root.append(new ScrollElement());
    cell.overflowX = "hidden";
    cell.textOverflow = "ellipsis";
    cell.action = new ScrollElement();
    cell.scrollWidth = 1400;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        maximum: 800,
        sources: [{ id: 0, label: "Section 1" }],
      }),
    );
    watcher.scrollTo(800);
    expect(toolbar.scrollLeft).toBe(800);
    expect(cell.scrollLeft).toBe(0);
    watcher.dispose();
  });

  it("moves the page in both directions and clamps both ends", () => {
    const root = new ScrollElement();
    root.scrollWidth = 1700;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith({
      left: 260,
      width: 800,
      position: 0,
      maximum: 900,
      sourceId: 0,
      sources: [{ id: 0, label: "Page" }],
    });
    watcher.scrollTo(600);
    flush();
    expect(root.scrollLeft).toBe(600);
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ position: 600 }),
    );
    watcher.scrollTo(2000);
    expect(root.scrollLeft).toBe(900);
    watcher.scrollTo(-100);
    expect(root.scrollLeft).toBe(0);
    watcher.dispose();
  });

  it("controls a tall nested table without waiting for its bottom scrollbar", () => {
    const root = new ScrollElement();
    const table = root.append(new ScrollElement());
    table.scrollWidth = 1800;
    table.bottom = 2400;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    watcher.scrollTo(1000);
    flush();
    expect(table.scrollLeft).toBe(1000);
    expect(root.scrollLeft).toBe(0);
    table.scrollLeft = 350;
    root.event("scroll", table);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ position: 350 }),
    );
    watcher.dispose();
  });

  it("follows the section used with a pointer or keyboard, not the control itself", () => {
    const root = new ScrollElement();
    root.scrollWidth = 1800;
    const table = root.append(new ScrollElement());
    table.scrollWidth = 1600;
    const button = table.append(new ScrollElement());
    const control = root.append(new ScrollElement());
    control.isControl = true;
    const watcher = watchHorizontalScroll(root.element(), vi.fn());
    flush();
    watcher.scrollTo(100);
    expect(root.scrollLeft).toBe(100);
    root.event("focusin", button);
    flush();
    root.event("pointerdown", control);
    flush();
    watcher.scrollTo(700);
    expect(table.scrollLeft).toBe(700);
    expect(root.scrollLeft).toBe(100);
    watcher.dispose();
  });

  it("offers a bottom slider before a wide section below the fold is visible", () => {
    const root = new ScrollElement();
    const table = root.append(new ScrollElement());
    table.top = 1400;
    table.bottom = 3000;
    table.scrollWidth = 1800;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ maximum: 1000 }),
    );
    watcher.scrollTo(1000);
    expect(table.scrollLeft).toBe(1000);
    expect(table.scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
    });
    watcher.dispose();
  });

  it("lets every wide section be selected, retaining its own position", () => {
    const root = new ScrollElement();
    const first = root.append(new ScrollElement());
    first.scrollWidth = 1400;
    first.name = "Sales by territory";
    const second = root.append(new ScrollElement());
    second.scrollWidth = 2200;
    second.name = "Issue board";
    second.top = 1000;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceId: 0,
        sources: [
          { id: 0, label: "Sales by territory" },
          { id: 1, label: "Issue board" },
        ],
      }),
    );
    watcher.scrollTo(300);
    watcher.select(1);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceId: 1, position: 0, maximum: 1400 }),
    );
    watcher.scrollTo(1000);
    expect(second.scrollLeft).toBe(1000);
    expect(first.scrollLeft).toBe(300);
    watcher.select(0);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ position: 300 }),
    );
    second.scrollWidth = 800;
    watcher.select(1);
    mutationCallback();
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({
        sourceId: 0,
        sources: [{ id: 0, label: "Sales by territory" }],
      }),
    );
    watcher.select(999);
    watcher.dispose();
  });

  it("follows newly visible sections without requiring a click inside them", () => {
    const root = new ScrollElement();
    const first = root.append(new ScrollElement());
    first.scrollWidth = 1500;
    const second = root.append(new ScrollElement());
    second.scrollWidth = 1900;
    second.top = 900;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    first.bottom = -50;
    second.top = 100;
    root.event("scroll");
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceId: 1, maximum: 1100 }),
    );
    watcher.dispose();
  });

  it("tracks native scrolling in a second wide section without a pointer click", () => {
    const root = new ScrollElement();
    const first = root.append(new ScrollElement());
    first.scrollWidth = 1500;
    const second = root.append(new ScrollElement());
    second.scrollWidth = 1900;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    second.scrollLeft = 450;
    root.event("scroll", second);
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ sourceId: 1, position: 450 }),
    );
    watcher.dispose();
  });

  it("observes deep fitting sections before font or image growth makes them wide", () => {
    const root = new ScrollElement();
    const wrapper = root.append(new ScrollElement());
    wrapper.overflowX = "visible";
    const section = wrapper.append(new ScrollElement());
    const content = section.append(new ScrollElement());
    content.overflowX = "visible";
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(null);
    const targets = observeResize.mock.calls.map(([element]) => element);
    expect(targets.some((element) => element === section)).toBe(true);
    expect(targets.some((element) => element === content)).toBe(true);
    section.scrollWidth = 1600;
    resizeCallback();
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ maximum: 800 }),
    );
    watcher.dispose();
  });

  it("updates on content changes, scrolling and resize; clears stale sources", () => {
    const root = new ScrollElement();
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    root.scrollWidth = 1600;
    mutationCallback();
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ maximum: 800 }),
    );
    root.clientWidth = 1000;
    resizeCallback();
    flush();
    expect(publish).toHaveBeenLastCalledWith(
      expect.objectContaining({ width: 1000, maximum: 600 }),
    );
    root.scrollWidth = 1000;
    mutationCallback();
    flush();
    expect(publish).toHaveBeenLastCalledWith(null);
    watcher.scrollTo(300);
    expect(root.scrollLeft).toBe(0);
    expect(mutationObserve.mock.calls[0]?.[0]).toBe(root);
    expect(mutationObserve.mock.calls[0]?.[1]).toMatchObject({
      characterData: true,
      childList: true,
      subtree: true,
    });
    watcher.dispose();
    expect(disconnectResize).toHaveBeenCalledOnce();
    expect(disconnectMutation).toHaveBeenCalledOnce();
    expect(root.removeEventListener).toHaveBeenCalledWith(
      "scroll",
      expect.any(Function),
      true,
    );
    expect(windowRemove).toHaveBeenCalledWith("resize", expect.any(Function));
    expect(queued).toBeNull();
  });
});

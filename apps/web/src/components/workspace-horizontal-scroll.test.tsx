import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchHorizontalScroll } from "./workspace-horizontal-scroll";

/** Geometry boundary only; real scrolling/controls are also exercised in Chrome. */
class ScrollElement {
  clientWidth = 800;
  scrollWidth = 800;
  scrollLeft = 0;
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
  closest() {
    return this.isControl ? this : null;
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
        observe = vi.fn();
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
      addEventListener: vi.fn(),
      removeEventListener: windowRemove,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it("hides the control when content fits and ignores clipped/nonvisible overflow", () => {
    const root = new ScrollElement();
    const clipped = root.append(new ScrollElement());
    clipped.scrollWidth = 1400;
    clipped.overflowX = "hidden";
    const offscreen = root.append(new ScrollElement());
    offscreen.scrollWidth = 1400;
    offscreen.top = 900;
    offscreen.bottom = 1100;
    const publish = vi.fn();
    const watcher = watchHorizontalScroll(root.element(), publish);
    flush();
    expect(publish).toHaveBeenLastCalledWith(null);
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

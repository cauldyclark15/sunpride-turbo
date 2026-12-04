/** Rage clicks: 3+ clicks on the same element within 1 s (one event per burst), or clicks on disabled controls. */
import { mask } from "./redact";

export const RAGE_CLICKS = 3;
export const RAGE_WINDOW_MS = 1000;

export class RageClickDetector {
  private target: unknown = null;
  private times: number[] = [];
  private reported = false;

  /** Returns true exactly once per burst, on the click that makes it a rage click. */
  click(target: unknown, at: number): boolean {
    if (target !== this.target) {
      this.target = target;
      this.times = [];
      this.reported = false;
    }
    this.times = [
      ...this.times.filter((time) => at - time < RAGE_WINDOW_MS),
      at,
    ];
    if (this.times.length === 1) this.reported = false;
    if (this.times.length >= RAGE_CLICKS && !this.reported) {
      this.reported = true;
      return true;
    }
    return false;
  }
}

type ElementLike = {
  tagName?: string;
  getAttribute(name: string): string | null;
  closest?(selector: string): ElementLike | null;
};

const INTERACTIVE =
  "button,a,[role=button],[role=link],[role=tab],[role=menuitem],[role=checkbox],[role=switch],input,select,textarea,label,[data-testid],[aria-label]";

/** The element a click was meant for: the nearest control, else what was hit. */
export function clickTarget<T extends ElementLike>(element: T): T {
  return ((element.closest?.(INTERACTIVE) as T | null) ?? element) as T;
}

/** data-testid, else aria-label (redacted, short), else the tag. Never the element's text. */
export function describeTarget(element: ElementLike): string {
  const testId = element.getAttribute("data-testid");
  if (testId) return testId.slice(0, 80);
  const label = element.getAttribute("aria-label");
  if (label) return mask(label).slice(0, 60);
  return (element.tagName ?? "unknown").toLowerCase();
}

export function isDisabledControl(element: ElementLike): boolean {
  return Boolean(
    element.closest?.(
      '[disabled],[aria-disabled="true"],[data-disabled="true"]',
    ),
  );
}

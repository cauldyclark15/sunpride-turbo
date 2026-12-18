import type { Tone } from "../format";

/** Semantic tokens keep the same status legible in both themes. */
export const TONE_DOT: Record<Tone, string> = {
  ok: "bg-success",
  watch: "bg-warning",
  behind: "bg-danger",
  info: "bg-foreground",
  neutral: "bg-muted",
};

export const TONE_TEXT: Record<Tone, string> = {
  ok: "text-success-soft-foreground",
  watch: "text-warning-soft-foreground",
  behind: "text-danger-soft-foreground",
  info: "text-foreground",
  neutral: "text-muted",
};

export const TONE_BAR: Record<Tone, string> = TONE_DOT;

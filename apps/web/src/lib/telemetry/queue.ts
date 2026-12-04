/**
 * Bounded, storage-backed event queue. Never throws: a full or blocked
 * localStorage degrades to memory only. Oldest events go first when full, and
 * nothing older than 7 days is kept (contract v1).
 */
export type QueuedEvent = {
  id: string;
  ts: string;
  type: string;
  screen: string | null;
  props: Record<string, unknown>;
  session_id: string;
};

export const MAX_QUEUE = 500;
export const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export type KeyValueStorage = Pick<
  Storage,
  "getItem" | "setItem" | "removeItem"
>;

export class EventQueue {
  private memory: QueuedEvent[] = [];

  constructor(
    private readonly storage: KeyValueStorage | null,
    private readonly key: string,
    private readonly now: () => number = Date.now,
    private readonly max = MAX_QUEUE,
  ) {}

  /** Current events, oldest first, already pruned. Re-read each time so tabs share one queue. */
  all(): QueuedEvent[] {
    let events = this.memory;
    if (this.storage) {
      try {
        const raw = this.storage.getItem(this.key);
        const parsed: unknown = raw ? JSON.parse(raw) : [];
        events = Array.isArray(parsed) ? (parsed as QueuedEvent[]) : [];
      } catch {
        events = this.memory;
      }
    }
    return this.prune(events);
  }

  push(event: QueuedEvent) {
    this.write([...this.all(), event]);
  }

  remove(ids: ReadonlySet<string>) {
    if (!ids.size) return;
    this.write(this.all().filter((event) => !ids.has(event.id)));
  }

  size() {
    return this.all().length;
  }

  private prune(events: QueuedEvent[]) {
    const cutoff = this.now() - MAX_AGE_MS;
    const fresh = events.filter(
      (event) =>
        event && typeof event.id === "string" && Date.parse(event.ts) >= cutoff,
    );
    return fresh.length > this.max
      ? fresh.slice(fresh.length - this.max)
      : fresh;
  }

  private write(events: QueuedEvent[]) {
    const kept = this.prune(events);
    this.memory = kept;
    if (!this.storage) return;
    try {
      if (kept.length) this.storage.setItem(this.key, JSON.stringify(kept));
      else this.storage.removeItem(this.key);
    } catch {
      // Quota or privacy mode: keep the newest half in storage, the rest in memory.
      try {
        this.storage.setItem(
          this.key,
          JSON.stringify(kept.slice(Math.floor(kept.length / 2))),
        );
      } catch {
        // memory only
      }
    }
  }
}

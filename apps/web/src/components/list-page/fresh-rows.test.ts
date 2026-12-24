import { describe, expect, it } from "vitest";
import { ApiStore } from "../../lib/api/store";
import { hashKey } from "../../lib/api/key";
import { ApiError } from "../../lib/api/errors";
import { readFreshRows } from "./fresh-rows";

const signal = () => new AbortController().signal;

async function shown(store: ApiStore, answers: (() => string[])[]) {
  const hash = hashKey(["rows"]);
  let call = 0;
  store.observe<string[]>(
    hash,
    () => async () => answers[Math.min(call++, answers.length - 1)]!(),
    () => {},
  );
  await store.fetch(hash);
  return () => ({ rows: store.getSnapshot<string[]>(hash).data! });
}

describe("downloading what a page shows", () => {
  it("reads the list again instead of using the cached screen", async () => {
    const store = new ApiStore();
    const latest = await shown(store, [() => ["old"], () => ["old", "new"]]);
    // The page must not swap to "Loading" and close the Download panel.
    const busy: boolean[] = [];
    const hash = hashKey(["rows"]);
    store.observe<string[]>(
      hash,
      () => async () => ["old", "new"],
      () => busy.push(store.getSnapshot(hash).isFetching),
    );
    expect(await readFreshRows(store, latest, signal())).toEqual([
      "old",
      "new",
    ]);
    expect(busy).not.toContain(true);
  });
  it("downloads nothing after access is withdrawn", async () => {
    const store = new ApiStore();
    const latest = await shown(store, [
      () => ["secret"],
      () => {
        throw new ApiError({
          code: "forbidden",
          message: "No access",
          status: 403,
        });
      },
    ]);
    await expect(readFreshRows(store, latest, signal())).rejects.toMatchObject({
      status: 403,
    });
  });
  it("refuses a list the server cut short", async () => {
    const store = new ApiStore();
    await expect(
      readFreshRows(store, () => ({ rows: [1], truncated: true }), signal()),
    ).rejects.toThrow("too long to download in full");
  });
});

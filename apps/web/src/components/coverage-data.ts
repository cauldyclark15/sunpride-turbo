"use client";
import { useRef } from "react";
import { apiFetch, useApi, useLive, useMutate } from "../lib/api";
import { collectTablePages } from "./list-page/table-model";
import type {
  Endpoint,
  FunctionArgs,
  FunctionReturnType,
} from "./coverage-model";

export function useCoverageQuery<T extends Endpoint<unknown, unknown>>(
  ref: T,
  args: FunctionArgs<T> | "skip",
): FunctionReturnType<T> | undefined {
  const skipped = args === "skip";
  const query = useApi<FunctionReturnType<T>>(
    skipped ? null : ["coverage", ref.name, JSON.stringify(args)],
    ({ signal }) =>
      apiFetch(ref.path, { query: { input: JSON.stringify(args) }, signal }),
  );
  useLive(skipped ? null : ["coverage"], [["coverage"]]);
  if (query.error) throw query.error;
  return query.data;
}
/** Every page of a paged coverage read, so the table holds the whole list. */
export function useCoverageAll<Row>(
  ref: { name: string; path: string },
  args: object,
) {
  const query = useApi<Row[]>(
    ["coverage", ref.name, "all", JSON.stringify(args)],
    ({ signal }) =>
      collectTablePages(
        async (cursor) => {
          const result = await apiFetch<{
            page: Row[];
            isDone: boolean;
            continueCursor: string;
          }>(ref.path, {
            query: {
              input: JSON.stringify({
                ...args,
                paginationOpts: { numItems: 100, cursor },
              }),
            },
            signal,
          });
          return {
            rows: result.page,
            next: result.isDone ? null : result.continueCursor,
          };
        },
        (row) => (row as { outletId: string }).outletId,
        signal,
      ),
  );
  useLive(["coverage"], [["coverage"]]);
  if (query.error) throw query.error;
  return query.data;
}
export function useCoverageMutation<A, R>(ref: Endpoint<A, R>) {
  const { mutate } = useMutate();
  const pending = useRef(new Map<string, string>());
  return async (body: A): Promise<R> => {
    const serialized = JSON.stringify(body);
    let key = pending.current.get(serialized);
    if (!key) {
      key = crypto.randomUUID();
      pending.current.set(serialized, key);
    }
    const result = await mutate<R>(
      ref.path,
      { ...body, idempotencyKey: key },
      { invalidate: [["coverage"]] },
    );
    pending.current.delete(serialized);
    return result;
  };
}
export function useCoverageClient() {
  return {
    query: <A, R>(ref: Endpoint<A, R>, args: A) =>
      apiFetch<R>(ref.path, { query: { input: JSON.stringify(args) } }),
  };
}

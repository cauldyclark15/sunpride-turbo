/** F-025 / SP-0327: serialize disposable databases by default. Concurrent DROP
 * checkpoints can exceed lifecycle limits while other files are still writing.
 * Keep every test, timeout and latency assertion unchanged; opt-in parallelism
 * remains bounded for hosts that can support it.
 * @param {string|undefined} value */
export function testFileConcurrency(value) {
  if (value === undefined) return 1;
  if (!/^[1-4]$/.test(value))
    throw new Error("SP_TEST_CONCURRENCY must be an integer from 1 to 4");
  return Number(value);
}

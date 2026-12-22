import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Next keeps JSX for its compiler; Vitest needs a JSX transform for component tests.
export default defineConfig({
  // Release checks share the host with other builds; avoid a worker per CPU.
  test: { maxWorkers: 2 },
  oxc: { jsx: { runtime: "automatic" } },
  resolve: {
    alias: { "@/": fileURLToPath(new URL("./src/", import.meta.url)) },
  },
});

import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// DB integration tests. Not part of `pnpm verify`; run with `pnpm test:integration`.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["./tests/integration/global-setup.ts"],
    fileParallelism: false,
    testTimeout: 15_000,
  },
});

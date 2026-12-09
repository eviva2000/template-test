import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Unit tests only. They never touch a database; DB tests live in
// tests/integration and run through `pnpm test:integration`.
export default defineConfig({
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    include: ["src/**/*.test.ts"],
    exclude: ["node_modules/**", "tests/integration/**"],
  },
});

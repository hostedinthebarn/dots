import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pure rules and config tests run in node; the board view needs a DOM.
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8" as const,
      include: ["src/**/*.ts"],
      exclude: ["src/client/main.ts"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
      reporter: ["text", "html", "lcov"],
    },
  },
});

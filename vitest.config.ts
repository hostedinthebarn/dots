import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Pure rules and config tests run in node; the board view needs a DOM.
    environment: "node",
    include: ["test/**/*.test.ts"],
    coverage: {
      provider: "v8" as const,
      include: ["src/**/*.ts"],
      // main.ts is the browser's start-up; the two Workers files need the Workers runtime, so the e2e suite covers them.
      exclude: ["src/client/main.ts", "src/server/game-room.ts", "src/server/worker.ts"],
      thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 },
      reporter: ["text", "html", "lcov"],
    },
  },
});

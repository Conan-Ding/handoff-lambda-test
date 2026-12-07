import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.e2e.test.ts"],
    // A real handoff (Bedrock agent + PDF + upload) can take minutes.
    testTimeout: 10 * 60 * 1000,
    hookTimeout: 60 * 1000,
    // Show our own log lines live (they are the demo's running commentary), not only on failure.
    disableConsoleIntercept: true,
    // Tests hit one shared environment; run them one at a time.
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});

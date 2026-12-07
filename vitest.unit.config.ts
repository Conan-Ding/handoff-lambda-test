import { defineConfig } from "vitest/config";

// Offline tests of this app's own logic (config, triggers, S3 verification) with AWS mocked.
// `npm test` runs the real end-to-end tests instead (vitest.config.ts).
export default defineConfig({
  test: {
    include: ["tests/unit/**/*.test.ts"],
  },
});

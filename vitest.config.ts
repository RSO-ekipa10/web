import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Not measured: main.tsx only mounts the app, and the other files hold nothing but types.
const notMeasured = ["src/main.tsx", "src/vite-env.d.ts", "src/**/types.ts"];

export default defineConfig({
  plugins: [react()],
  test: {
    // jsdom and a fake OIDC client: no browser, no network, no Keycloak, no Docker.
    environment: "jsdom",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
    css: false,
    // A test that types a whole form takes over 5 s on a busy machine; the limit is for one that hangs.
    testTimeout: 20_000,
    // The pipeline keeps reports/ with the run's artifacts.
    reporters: ["default", "junit"],
    outputFile: { junit: "reports/junit.xml" },
    coverage: {
      provider: "v8",
      include: ["src/**/*.{ts,tsx}"],
      exclude: notMeasured,
      reportsDirectory: "coverage",
      reporter: ["text", "json-summary", "lcov"],
      thresholds: { lines: 80, statements: 80, functions: 80 },
    },
  },
});

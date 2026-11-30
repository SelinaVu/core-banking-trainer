import { defineConfig, devices } from "@playwright/test";
import path from "node:path";

const runDir = process.env.QA_RUN_DIR ?? path.resolve(__dirname, "../../../qa-reports/_adhoc");

export default defineConfig({
  testDir: path.resolve(__dirname, "tests/e2e"),
  outputDir: path.join(runDir, "e2e-artifacts"),
  timeout: 45_000,
  workers: 1,
  retries: 0,
  reporter: [
    ["list"],
    ["json", { outputFile: path.join(runDir, "logs", "e2e-results.json") }],
  ],
  use: {
    baseURL: process.env.QA_BASE_URL ?? "http://localhost:3100",
    viewport: { width: 1440, height: 900 },
    screenshot: "only-on-failure",
    trace: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
});

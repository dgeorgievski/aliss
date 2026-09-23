import { defineConfig, devices } from "@playwright/test";
const portalOrigin = process.env.ALISS_PORTAL_ORIGIN ?? "http://127.0.0.1:8080";
if (!["http://127.0.0.1:8080", "http://127.0.0.1:5173"].includes(portalOrigin))
  throw new Error("Unsupported local portal origin");

export default defineConfig({
  testDir: "./e2e",
  outputDir: "./test-results",
  reporter: [["./e2e/sanitized-reporter.ts"]],
  preserveOutput: "never",
  use: {
    baseURL: portalOrigin,
    screenshot: "off",
    trace: "off",
    video: "off",
  },
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"] } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});

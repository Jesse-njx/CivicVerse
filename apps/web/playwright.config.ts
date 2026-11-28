import { existsSync } from "node:fs";
import { defineConfig, devices } from "@playwright/test";

// Headless only. Uses Playwright's bundled Chromium when downloaded; otherwise the locally installed
// Google Chrome in headless mode with a throwaway profile (never the user's own browser profile).
const SYSTEM_CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BASE = process.env.CIVICVERSE_WEB ?? "http://127.0.0.1:5175";
export const launch = process.env.PW_CHROME
  ? { executablePath: process.env.PW_CHROME }
  : existsSync(SYSTEM_CHROME) ? { channel: "chrome" as const } : {};

export default defineConfig({
  testDir: "./e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: BASE,
    headless: true,
    trace: "retain-on-failure",
    ...launch,
    launchOptions: { args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"], viewport: { width: 1440, height: 900 } } }],
  webServer: {
    command: "../../scripts/dev.sh",
    url: BASE,
    reuseExistingServer: true,
    timeout: 240_000,
  },
});

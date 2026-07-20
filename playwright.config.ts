import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config para NerTracker.
 * Rode `bun run dev` antes ou defina E2E_BASE_URL apontando para
 * um deploy publicado.
 *
 * Retries/timeout: apenas os specs marcados como *flaky* recebem retry
 * (via grep-tag @flaky no CI). Testes de segurança falham imediatamente.
 */
const isFlakyRun = process.env.E2E_FLAKY_RETRIES === "1";

export default defineConfig({
  testDir: "./e2e",
  timeout: isFlakyRun ? 60_000 : 30_000,
  expect: { timeout: isFlakyRun ? 10_000 : 5_000 },
  retries: isFlakyRun ? 2 : 0,
  fullyParallel: true,
  reporter: process.env.CI
    ? [["github"], ["html", { open: "never", outputFolder: "playwright-report" }]]
    : "list",
  outputDir: "test-results",
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});

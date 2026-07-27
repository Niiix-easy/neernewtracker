import { defineConfig, devices } from "@playwright/test";

/**
 * Playwright config para NerTracker.
 * Rode `bun run dev` antes ou defina E2E_BASE_URL apontando para
 * um deploy publicado.
 *
 * Captura HAR + vídeo apenas em falhas para facilitar diagnóstico de
 * problemas de rede/renderização sem inflar artefatos em suites verdes.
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
    // HAR gravado sempre; Playwright descarta automaticamente ao usar
    // `retain-on-failure` no reporter HTML. Mantemos o arquivo em disco
    // para ser anexado como artifact no CI (network diagnostics).
    contextOptions: {
      recordHar: {
        path: `test-results/har/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.har`,
        mode: "minimal",
        content: "omit",
      },
    },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // Permite apontar para um Chromium já presente no ambiente (CI/sandbox)
        // sem exigir `playwright install`.
        ...(process.env.E2E_CHROMIUM_PATH
          ? { launchOptions: { executablePath: process.env.E2E_CHROMIUM_PATH } }
          : {}),
      },
    },
  ],
});

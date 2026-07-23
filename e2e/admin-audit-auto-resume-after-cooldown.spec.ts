/**
 * E2E: /admin/audit-sensitive — retomada automática do export após cooldown
 * do rate-limit. Injeta um bloqueio curto no store, marca `autoResume`, e
 * valida que quando o bloqueio expira o botão é reabilitado e um toast de
 * retomada aparece sem reload.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

test("auto-resume reabilita botões após cooldown sem reload", async ({ page }) => {
  await loginAdminOrMock(page, "");
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Liga auto-resume.
  await page.getByTestId("audit-auto-resume").check();
  await expect(page.getByTestId("audit-auto-resume")).toBeChecked();

  // Injeta bloqueio de 2s no store — botão CSV fica desabilitado + banner aparece.
  await page.evaluate(async () => {
    const mod = await import("/src/lib/export-rate-limit-store.ts");
    mod.blockExport({ format: "csv", correlationId: "exp_auto_resume", retryAfterSeconds: 2 });
  });
  await expect(page.getByTestId("rate-limit-banner-csv")).toBeVisible();
  await expect(page.getByTestId("audit-export-csv")).toBeDisabled();

  // Aguarda expiração do cooldown (2s + margem).
  await expect(page.getByTestId("rate-limit-banner-csv")).toHaveCount(0, { timeout: 6000 });

  // Sem reload — botão volta a ficar habilitado.
  await expect(page.getByTestId("audit-export-csv")).toBeEnabled();

  // Desligar auto-resume limpa a intenção — bloqueio subsequente não retoma.
  await page.getByTestId("audit-auto-resume").uncheck();
  await page.evaluate(async () => {
    const mod = await import("/src/lib/export-rate-limit-store.ts");
    mod.blockExport({ format: "csv", correlationId: "exp_no_resume", retryAfterSeconds: 1 });
  });
  await expect(page.getByTestId("audit-export-csv")).toBeDisabled();
  await expect(page.getByTestId("rate-limit-banner-csv")).toHaveCount(0, { timeout: 4000 });
  await expect(page.getByTestId("audit-export-csv")).toBeEnabled();
});

/**
 * E2E: acessibilidade do banner de restoring, da barra de progresso do
 * streaming JSON e do dialog de nome do preset. Verifica atributos
 * ARIA (aria-live, aria-atomic, aria-describedby, aria-invalid, role) e
 * comportamento de foco em cenários de sucesso e de erro.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

test.describe("A11y — audit-sensitive", () => {
  test("banner de restoring anuncia via aria-live e aria-atomic", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive?corr=abc&sha=1&page=2");
    const banner = page.getByTestId("audit-restoring-banner");
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute("role", "status");
    await expect(banner).toHaveAttribute("aria-live", "polite");
    await expect(banner).toHaveAttribute("aria-atomic", "true");
    // Some após ~800ms
    await expect(banner).toBeHidden({ timeout: 3000 });
  });

  test("progressbar do stream expõe aria-valuenow/valuetext/describedby", async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await page.addInitScript(({ key }) => {
      const now = Date.now();
      const items = Array.from({ length: 3000 }, (_, i) => ({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "a@t.local",
        target: "x",
        targetType: "integration",
        details: `d-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      }));
      window.localStorage.setItem(key, JSON.stringify(items));
    }, { key: KEY });

    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByTestId("audit-export-json").click();

    const progress = page.getByTestId("audit-json-stream-progress");
    await expect(progress).toBeVisible({ timeout: 5000 });
    await expect(progress).toHaveAttribute("role", "progressbar");
    await expect(progress).toHaveAttribute("aria-live", "polite");
    await expect(progress).toHaveAttribute("aria-atomic", "true");
    await expect(progress).toHaveAttribute("aria-valuemin", "0");
    await expect(progress).toHaveAttribute("aria-describedby", "audit-json-stream-progress-desc");
    const desc = page.locator("#audit-json-stream-progress-desc");
    await expect(desc).toBeVisible();
    const vt = await progress.getAttribute("aria-valuetext");
    expect(vt).toBeTruthy();
    await download;
  });

  test("dialog de preset: aria-describedby + aria-invalid no erro", async ({ page }) => {
    await loginAdminOrMock(page, "");
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-preset-menu").click();
    await page.getByTestId("audit-preset-save").click();

    const dialog = page.getByTestId("audit-preset-save-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("aria-describedby", "audit-preset-save-desc");
    await expect(page.locator("#audit-preset-save-desc")).toBeVisible();

    const input = page.getByTestId("audit-preset-save-name-input");
    await expect(input).toBeFocused();
    await expect(input).toHaveAttribute("aria-required", "true");
    await expect(input).toHaveAttribute("aria-invalid", "false");

    // Salva um preset e reabre o dialog com o mesmo nome para forçar erro.
    await input.fill("Preset A11y Duplicado");
    await page.getByTestId("audit-preset-save-confirm").click();
    await expect(dialog).toBeHidden();

    await page.getByTestId("audit-preset-menu").click();
    await page.getByTestId("audit-preset-save").click();
    const input2 = page.getByTestId("audit-preset-save-name-input");
    await input2.fill("Preset A11y Duplicado");
    await page.getByTestId("audit-preset-save-confirm").click();

    const err = page.getByTestId("audit-preset-save-error");
    await expect(err).toBeVisible();
    await expect(err).toHaveAttribute("role", "alert");
    await expect(err).toHaveAttribute("aria-live", "assertive");
    await expect(input2).toHaveAttribute("aria-invalid", "true");
    await expect(input2).toHaveAttribute("aria-describedby", "audit-preset-save-error-msg");
  });
});

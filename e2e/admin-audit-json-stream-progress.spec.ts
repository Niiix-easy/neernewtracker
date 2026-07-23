/**
 * E2E: progresso do streaming do JSON em "todos filtrados".
 * Verifica que a UI mostra progresso (aria-live=polite, role=progressbar,
 * aria-valuenow crescente) sem bloquear a navegação/interação.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 4000;

test("progresso visível e não-bloqueante durante stream JSON", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(6, "0")}`,
          action: i % 2 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `integ_${i % 5}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n: N },
  );

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  // Dispara export (não aguarda o download aqui — precisamos observar o progresso).
  const downloadPromise = page.waitForEvent("download", { timeout: 60_000 });
  await page.getByTestId("audit-export-json").click();

  const progress = page.getByTestId("audit-json-stream-progress");
  await expect(progress).toBeVisible({ timeout: 5000 });
  await expect(progress).toHaveAttribute("role", "progressbar");
  await expect(progress).toHaveAttribute("aria-live", "polite");
  await expect(progress).toHaveAttribute("aria-valuemax", String(N));

  // aria-valuenow deve avançar (não fica em 0).
  const firstNow = Number(await progress.getAttribute("aria-valuenow") ?? "0");
  await page.waitForTimeout(120);
  const secondNow = Number(await progress.getAttribute("aria-valuenow") ?? "0");
  expect(secondNow).toBeGreaterThanOrEqual(firstNow);
  expect(secondNow).toBeGreaterThan(0);

  // Não-bloqueante: conseguimos interagir com input de filtro enquanto o
  // stream está rodando (o setTimeout(0) entre chunks devolve o controle ao UI).
  const filter = page.getByTestId("audit-filter-q");
  await filter.focus();
  await filter.type("x", { delay: 10 });
  await expect(filter).toBeFocused();

  // Aguarda o download concluir e o progresso desaparecer.
  const download = await downloadPromise;
  expect(await download.path()).toBeTruthy();
  await expect(progress).toHaveCount(0, { timeout: 5000 });
});

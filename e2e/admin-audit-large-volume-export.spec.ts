/**
 * E2E: volume grande em /admin/audit-sensitive — semeia ~5000 eventos no
 * cache local (`neertracker.admin.sensitive.log`), valida que o export
 * "todos filtrados" (JSON) completa dentro de limite de tempo razoável e
 * que amostras exportadas batem com o que a tabela mostra.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 5000;

test("export 'todos filtrados' com 5000 eventos: rápido e íntegro", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");

  // Injeta antes de qualquer render.
  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `evt_${String(i).padStart(6, "0")}`,
          action: i % 3 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 4}@test.local`,
          target: `integ_${i % 8}`,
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

  // Confirma volume total filtrado.
  const totalText = await page.getByTestId("audit-filtered-count-value").textContent();
  expect(Number(totalText ?? "0")).toBeGreaterThanOrEqual(N);

  // Escopo "todos filtrados" (checkbox desmarcado por padrão).
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  // Coleta IDs da amostra visível (primeira página) para conferência.
  const sample = await page.$$eval(
    '[data-testid="audit-row"]',
    (rows) => rows.slice(0, 10).map((r) => (r as HTMLElement).getAttribute("data-id") ?? ""),
  );
  expect(sample.length).toBeGreaterThan(0);

  // Dispara export JSON e mede tempo.
  const started = Date.now();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByTestId("audit-export-json").click(),
  ]);
  const filePath = await download.path();
  if (!filePath) throw new Error("download sem path");
  const elapsed = Date.now() - started;

  // Limite: 45s para 5k linhas.
  expect(elapsed).toBeLessThan(45_000);

  const raw = await readFile(filePath, "utf8");
  const parsed = JSON.parse(raw) as {
    total: number;
    exported: number;
    entries: Array<{ id: string }>;
  };
  expect(parsed.total).toBeGreaterThanOrEqual(N);
  expect(parsed.exported).toBeGreaterThanOrEqual(N);
  expect(parsed.entries.length).toBeGreaterThanOrEqual(N);

  // Amostras (10 primeiras da tabela) precisam estar no export.
  const exportedIds = new Set(parsed.entries.map((e) => e.id));
  for (const id of sample) expect(exportedIds.has(id)).toBe(true);
});

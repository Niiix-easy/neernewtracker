/**
 * E2E: tentativa de export sem permissão. Como não-admin, a UI de export
 * do /admin/audit-sensitive não é montada, portanto nenhum evento
 * export_* é disparado. O usuário recebe feedback acessível via redirect
 * para /auth (landmark main visível) ou tela de acesso negado.
 */
import { test, expect, type Page } from "@playwright/test";

type TEvent = { event: string };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

test("Sem permissão: nenhuma telemetria de export é disparada e feedback é acessível", async ({ page }) => {
  test.setTimeout(30_000);

  // Sem login/mock: usuário anônimo
  await page.goto("/admin/audit-sensitive");

  // A route protegida deve redirecionar para /auth ou renderizar null.
  // Esperamos que os botões de export não existam.
  await expect(page.getByTestId("audit-export-csv")).toHaveCount(0);
  await expect(page.getByTestId("audit-export-json")).toHaveCount(0);
  await expect(page.getByTestId("audit-csv-stream-success")).toHaveCount(0);
  await expect(page.getByTestId("audit-json-stream-success")).toHaveCount(0);
  await expect(page.getByTestId("audit-csv-stream-error")).toHaveCount(0);
  await expect(page.getByTestId("audit-json-stream-error")).toHaveCount(0);

  // Feedback acessível: página tem landmark main OU um alerta/heading visível.
  const main = page.locator("main, [role=main]").first();
  const alert = page.locator('[role="alert"], [role="status"]').first();
  const hasMain = await main.count();
  const hasAlert = await alert.count();
  expect(hasMain + hasAlert).toBeGreaterThan(0);

  // Nenhum evento de export foi emitido
  const events = await readTelemetry(page);
  const exportEvents = events.filter((e) => e.event.startsWith("export_"));
  expect(exportEvents, `telemetria de export não deve existir: ${exportEvents.map((e) => e.event).join(",")}`).toEqual([]);
});

/**
 * E2E: cancelamento e retry do streaming JSON preservando o escopo
 * (resultados filtrados / página atual), sem recarregar a página e
 * mantendo o foco correto (botão de export após cancel, botão de
 * retry após falha).
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
  );
}

async function seed(page: Page, n: number, forceFail = false) {
  await page.addInitScript(({ key, n, forceFail }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < n; i++) {
      items.push({
        id: `corr_${String(i).padStart(4, "0")}`,
        action: i % 5 === 0 ? "export_failure" : "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: `integ_${i % 4}`,
        targetType: "integration",
        details: `payload-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
    window.sessionStorage.setItem("nertracker.e2e.navGuard", "0");
    window.addEventListener("beforeunload", () => {
      const cur = Number(window.sessionStorage.getItem("nertracker.e2e.navGuard") ?? "0");
      window.sessionStorage.setItem("nertracker.e2e.navGuard", String(cur + 1));
    });
    if (forceFail) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
  }, { key: KEY, n, forceFail });
}

async function navReloadCount(page: Page): Promise<number> {
  return page.evaluate(() => Number(window.sessionStorage.getItem("nertracker.e2e.navGuard") ?? "0"));
}

test("JSON [resultados filtrados]: cancel devolve foco e retry preserva o filtro", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");
  await seed(page, 4000);
  // Aplica filtro via URL para representar "resultados selecionados"
  // (subconjunto filtrado). O escopo do export permanece "all-filtered"
  // mas o total processado deve refletir o filtro.
  await page.goto("/admin/audit-sensitive?action=export_success");
  await page.getByTestId("audit-filtered-count-value").waitFor();
  const filteredTotal = Number(await page.getByTestId("audit-filtered-count-value").innerText());
  expect(filteredTotal).toBeGreaterThan(0);

  // 1) Cancela e valida foco + sem reload.
  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("audit-json-stream-cancel").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeHidden({ timeout: 5000 });

  await expect.poll(
    async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""),
    { timeout: 3000 },
  ).toBe("audit-export-json");
  expect(await navReloadCount(page)).toBe(0);

  // 2) Força falha e retry.
  await page.evaluate(() => {
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
  });
  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });
  // Foco autoenvia ao botão retry.
  await expect.poll(
    async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""),
    { timeout: 3000 },
  ).toBe("audit-json-stream-retry");

  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });
  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();
  await dl;
  expect(await navReloadCount(page)).toBe(0);

  const events = await readTelemetry(page);
  const starts = events.filter((e) => e.event === "export_json_start");
  expect(starts.length).toBeGreaterThanOrEqual(2);
  const totals = new Set(starts.map((s) => Number(s.context?.total ?? -1)));
  // O total (contagem processada) precisa ser igual entre execuções — filtro preservado.
  expect(totals.size).toBe(1);
  expect(totals.has(filteredTotal)).toBe(true);
});

test("JSON [página atual]: navegação por teclado após cancel e retry sem reload", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");
  await seed(page, 4000);
  await page.goto("/admin/audit-sensitive?page=2");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeVisible({ timeout: 5000 });
  await page.getByTestId("audit-json-stream-cancel").click();
  await expect(page.getByTestId("audit-json-stream-progress")).toBeHidden({ timeout: 5000 });

  await expect.poll(
    async () => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? ""),
    { timeout: 3000 },
  ).toBe("audit-export-json");

  // Teclado ainda responsivo.
  await page.keyboard.press("Tab");
  const afterTab = await page.evaluate(() => document.activeElement?.tagName ?? "");
  expect(afterTab).not.toBe("BODY");

  // URL preservada (página atual = 2).
  await expect(page).toHaveURL(/[?&]page=2\b/);
  expect(await navReloadCount(page)).toBe(0);

  // Retry após falha: URL segue a mesma.
  await page.evaluate(() => {
    (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
  });
  await page.getByTestId("audit-export-json").click();
  await expect(page.getByTestId("audit-json-stream-error")).toBeVisible({ timeout: 10_000 });
  await page.evaluate(() => {
    delete (window as unknown as { __forceExportFailure?: string }).__forceExportFailure;
  });
  const dl = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-json-stream-retry").click();
  await dl;

  await expect(page).toHaveURL(/[?&]page=2\b/);
  expect(await navReloadCount(page)).toBe(0);
});

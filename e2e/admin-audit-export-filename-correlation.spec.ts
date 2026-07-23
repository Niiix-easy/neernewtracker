/**
 * E2E: correlationId incluído no nome dos arquivos baixados (CSV e JSON).
 * Valida que o `download.suggestedFilename()` contém o segmento
 * `cid-<correlationId sanitizado>` correspondente ao correlationId
 * exibido/telemetrado.
 */
import { test, expect, type Page } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function seed(page: Page, n: number) {
  await page.addInitScript(({ key, n }) => {
    const now = Date.now();
    const items = [] as unknown[];
    for (let i = 0; i < n; i++) {
      items.push({
        id: `corr_${i}`,
        action: "export_success",
        actorId: null,
        actorEmail: "admin@test.local",
        target: "integ",
        targetType: "integration",
        details: `p-${i}`,
        route: "/admin/audit-sensitive",
        createdAt: new Date(now - i * 1000).toISOString(),
      });
    }
    window.localStorage.setItem(key, JSON.stringify(items));
  }, { key: KEY, n });
}

function san(s: string) {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "").slice(0, 40);
}

for (const kind of ["csv", "json"] as const) {
  test(`filename ${kind.toUpperCase()} inclui cid-<correlationId>`, async ({ page }) => {
    test.setTimeout(60_000);
    await loginAdminOrMock(page, "");
    await seed(page, kind === "csv" ? 600 : 400);
    await page.goto("/admin/audit-sensitive");
    await page.getByTestId("audit-filtered-count-value").waitFor();

    const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
    await page.getByTestId(`audit-export-${kind}`).click();
    const download = await dlPromise;

    const events = (await page.evaluate(
      () => ((window as unknown as { __nertrackerTelemetry?: TEvent[] }).__nertrackerTelemetry ?? []) as TEvent[],
    )) as TEvent[];
    const start = events.find((e) => e.event === `export_${kind}_start`);
    expect(start).toBeTruthy();
    const cid = String(start!.context?.correlationId ?? "");
    expect(cid).toMatch(/^(csv|json)-/);

    const name = download.suggestedFilename();
    expect(name).toContain(`cid-${san(cid)}`);
    expect(name.endsWith(`.${kind}`)).toBe(true);
  });
}

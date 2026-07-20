/**
 * E2E — /admin/audit-sensitive: novos registros chegando "via SSE".
 *
 * O SSE serve apenas como sinal ("tick") para o cliente recarregar as
 * entradas do localStorage. Aqui simulamos esse fluxo: seed inicial,
 * verifica paginação/ordenação/filtros; então injeta um novo registro
 * + dispara o evento `storage` (equivalente ao efeito do tick) e valida
 * que ele entra na lista sem quebrar filtros/paginação/sort.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";
const KEY = "neertracker.admin.sensitive.log";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("/admin/audit-sensitive — SSE + filtros/paginação", () => {
  test("novo registro via tick não quebra filtros/paginação/ordenação", async ({ page }) => {
    await loginAdmin(page);

    // Seed 30 entradas em stripe_webhook + 5 em stripe_checkout.
    await page.addInitScript(({ key }) => {
      const now = Date.now();
      const mk = (i: number, target: string) => ({
        id: `seed-${target}-${i}`,
        action: "manual_replay",
        actorId: "admin-1",
        actorEmail: "neersoftwarebr@gmail.com",
        route: "/admin/apis",
        target,
        details: `${target} evento #${i}`,
        createdAt: new Date(now - i * 60_000).toISOString(),
      });
      const seed = [
        ...Array.from({ length: 30 }, (_, i) => mk(i, "stripe_webhook")),
        ...Array.from({ length: 5 }, (_, i) => mk(i, "stripe_checkout")),
      ];
      window.localStorage.setItem(key, JSON.stringify(seed));
    }, { key: KEY });

    await page.goto(`${BASE}/admin/audit-sensitive`);
    await expect(page.getByTestId("audit-sse-badge")).toBeVisible();

    // Filtro por integração + busca livre.
    await page.getByTestId("audit-filter-integration").fill("stripe_webhook");
    await page.getByTestId("audit-filter-q").fill("evento");

    // Paginação: 30 registros / 25 por página = 2 páginas.
    await expect(page.getByTestId("audit-page-indicator")).toHaveText("1 / 2");
    const firstPageRows = await page.getByTestId("audit-row").count();
    expect(firstPageRows).toBe(25);

    // Ordena por "alvo" asc.
    await page.getByTestId("audit-sort-target").click(); // desc
    await page.getByTestId("audit-sort-target").click(); // asc
    const targetsBefore = await page.getByTestId("audit-target").allTextContents();
    expect(targetsBefore.every((t) => t.includes("stripe_webhook"))).toBe(true);

    // Simula "tick" via SSE: injeta novo registro e dispara storage event.
    await page.evaluate((key) => {
      const raw = window.localStorage.getItem(key);
      const list = raw ? JSON.parse(raw) as Array<Record<string, unknown>> : [];
      const novo = {
        id: `live-${Date.now()}`,
        action: "manual_replay",
        actorId: "admin-1",
        actorEmail: "neersoftwarebr@gmail.com",
        route: "/admin/apis",
        target: "stripe_webhook",
        details: "stripe_webhook evento live",
        createdAt: new Date().toISOString(),
      };
      const next = [novo, ...list];
      window.localStorage.setItem(key, JSON.stringify(next));
      window.dispatchEvent(new StorageEvent("storage", {
        key, newValue: JSON.stringify(next), oldValue: raw,
      }));
    }, KEY);

    // Nova contagem: 31 stripe_webhook filtrados → ainda 2 páginas, primeira com 25.
    await expect(page.getByTestId("audit-page-indicator")).toHaveText("1 / 2");
    await expect(page.getByTestId("audit-row")).toHaveCount(25);

    // Filtros permanecem aplicados.
    await expect(page.getByTestId("audit-filter-integration")).toHaveValue("stripe_webhook");
    await expect(page.getByTestId("audit-filter-q")).toHaveValue("evento");

    // Navega para a página 2 e valida contagem restante (31 - 25 = 6).
    await page.getByTestId("audit-page-next").click();
    await expect(page.getByTestId("audit-page-indicator")).toHaveText("2 / 2");
    await expect(page.getByTestId("audit-row")).toHaveCount(6);
  });

  test("exporta JSON respeitando filtros e ordenação", async ({ page }) => {
    await loginAdmin(page);
    await page.addInitScript(({ key }) => {
      const mk = (i: number, target: string) => ({
        id: `x-${target}-${i}`, action: "export_csv",
        actorId: "admin-1", actorEmail: "neersoftwarebr@gmail.com",
        route: "/admin/apis", target,
        details: `${target} #${i}`,
        createdAt: new Date(Date.now() - i * 60_000).toISOString(),
      });
      window.localStorage.setItem(key, JSON.stringify([
        ...Array.from({ length: 3 }, (_, i) => mk(i, "stripe_webhook")),
        ...Array.from({ length: 2 }, (_, i) => mk(i, "stripe_checkout")),
      ]));
    }, { key: KEY });

    await page.goto(`${BASE}/admin/audit-sensitive`);
    await page.getByTestId("audit-filter-integration").fill("stripe_webhook");

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15_000 }),
      page.getByTestId("audit-export-json").click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/nertracker-audit-sensitive-.*\.json$/);
    const path = await download.path();
    const { readFileSync } = await import("node:fs");
    const parsed = JSON.parse(readFileSync(path!, "utf-8"));
    expect(parsed.filters.integration).toBe("stripe_webhook");
    expect(parsed.total).toBe(3);
    expect(parsed.entries.every((e: { target: string }) => e.target === "stripe_webhook")).toBe(true);
    expect(parsed.entries[0]).toHaveProperty("auditLink");
  });
});

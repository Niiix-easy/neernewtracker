/**
 * E2E — telemetria SSE em /admin/audit-sensitive.
 * Simula queda do SSE e valida que evento de reconexão é emitido para o
 * buffer client-side (window.__nertrackerTelemetry) e que o banner de
 * fallback aparece.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/);
}

test.describe("/admin/audit-sensitive — telemetria SSE", () => {
  test("bloquear SSE dispara evento de reconexão e banner de fallback", async ({ page, context }) => {
    // Bloqueia o endpoint SSE antes de qualquer navegação.
    await context.route("**/api/public/audit-stream", (route) =>
      route.fulfill({ status: 503, body: "sse indisponivel" }),
    );

    await loginAdmin(page);
    await page.goto(`${BASE}/admin/audit-sensitive`);

    await expect(page.getByTestId("audit-sse-fallback-banner")).toBeVisible({ timeout: 10_000 });

    const events = await page.evaluate(() => {
      const w = window as unknown as { __nertrackerTelemetry?: Array<{ event: string }> };
      return (w.__nertrackerTelemetry ?? []).map((e) => e.event);
    });
    expect(events.some((n) => n === "audit_sse_reconnect")).toBe(true);
  });
});

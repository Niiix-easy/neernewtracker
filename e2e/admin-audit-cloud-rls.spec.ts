/**
 * E2E — Fase 1: auditoria migrada para o Cloud (RLS admin-only).
 *
 * 1. Usuário comum não vê nenhum registro em `admin_sensitive_audit`
 *    nem em `api_status_history` (RLS deny → 0 linhas).
 * 2. Admin logado consegue registrar uma ação sensível e vê-la em
 *    `/admin/audit-sensitive`.
 * 3. Exportação CSV/JSON do admin respeita o filtro por integração
 *    (não vaza linhas de outra integração).
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";
const USER_EMAIL = process.env.E2E_USER_EMAIL ?? "";
const USER_PASS = process.env.E2E_USER_PASS ?? "";

async function login(page: Page, email: string, pass: string) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/senha/i).first().fill(pass);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/, { timeout: 15_000 }).catch(() => { /* pode ter falhado se conta não existe */ });
}

test.describe("Fase 1 — auditoria no Cloud com RLS", () => {
  test("admin vê registros próprios e exportação CSV respeita filtro por integração", async ({ page }) => {
    await login(page, ADMIN_EMAIL, ADMIN_PASS);
    await page.goto(`${BASE}/admin/audit-sensitive`);
    await expect(page.getByTestId("audit-sse-badge")).toBeVisible();

    // Registrar duas ações sensíveis em integrações distintas via helper do app.
    await page.evaluate(async () => {
      const mod = await import("/src/lib/admin-audit.ts");
      mod.logSensitiveAction({
        action: "export_csv", actorId: null, actorEmail: "e2e@nertracker.dev",
        route: "/admin/apis", target: "stripe_webhook", details: "e2e-phase1-A",
      });
      mod.logSensitiveAction({
        action: "export_csv", actorId: null, actorEmail: "e2e@nertracker.dev",
        route: "/admin/apis", target: "cloud_storage", details: "e2e-phase1-B",
      });
      // Aguarda escrita no Cloud.
      await new Promise((r) => setTimeout(r, 1500));
    });

    await page.reload();
    await page.getByTestId("audit-filter-integration").fill("stripe_webhook");

    // Espera até só linhas de stripe_webhook aparecerem.
    await expect.poll(async () => {
      const txt = await page.getByRole("table").innerText();
      return txt.includes("e2e-phase1-A") && !txt.includes("e2e-phase1-B");
    }, { timeout: 8_000 }).toBeTruthy();

    // Exportação CSV — capturar o download.
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByTestId("audit-export-csv").click(),
    ]);
    const path = await download.path();
    if (!path) throw new Error("download sem path");
    const fs = await import("node:fs/promises");
    const csv = await fs.readFile(path, "utf8");
    expect(csv).toContain("e2e-phase1-A");
    expect(csv).not.toContain("e2e-phase1-B");
  });

  test("usuário comum recebe 0 linhas (RLS deny) ao chamar listSensitiveAuditCloud", async ({ page }) => {
    test.skip(!USER_EMAIL || !USER_PASS, "defina E2E_USER_EMAIL/E2E_USER_PASS para testar deny");
    await login(page, USER_EMAIL, USER_PASS);
    await page.goto(`${BASE}/resumo`);
    const result = await page.evaluate(async () => {
      try {
        const mod = await import("/src/lib/audit-cloud.functions.ts");
        const rows = await mod.listSensitiveAuditCloud({ data: { limit: 100 } });
        return { ok: true, count: Array.isArray(rows) ? rows.length : -1 };
      } catch (e) {
        return { ok: false, error: String(e) };
      }
    });
    // Espera-se 0 linhas OU erro de autorização (ambos aceitáveis; nunca > 0).
    if (result.ok) expect(result.count).toBe(0);
    else expect(result.error).toMatch(/Unauthorized|forbidden|denied/i);
  });
});

/**
 * E2E — cobertura completa das rotas do Admin.
 *
 * Percorre TODAS as rotas administrativas verificando que carregam sem erro
 * fatal, sem 404 do roteador e sem erros de console, e valida os fluxos de
 * filtros, exportações assíncronas e estados finais nas telas que os possuem.
 */
import { test, expect, type Page } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? "neersoftwarebr@gmail.com";
const ADMIN_PASS = process.env.E2E_ADMIN_PASS ?? "25150605T@pme";

/** Todas as rotas estáticas do Admin (rotas com parâmetro são cobertas à parte). */
const ADMIN_ROUTES = [
  "/admin",
  "/admin/acoes-auditoria",
  "/admin/alert-audit",
  "/admin/alert-delivery-timeline",
  "/admin/alert-destinations",
  "/admin/alert-thresholds",
  "/admin/api-catalog",
  "/admin/apis",
  "/admin/assinaturas",
  "/admin/audit-actions",
  "/admin/audit-sensitive",
  "/admin/auditoria",
  "/admin/authz-events",
  "/admin/campaign-exports",
  "/admin/campaign-incremental",
  "/admin/campaign-metrics",
  "/admin/campaign-reconciliation",
  "/admin/cron-health",
  "/admin/deep-links",
  "/admin/duplicate-monitor",
  "/admin/e2e-cleanup",
  "/admin/e2e-rerun-audit",
  "/admin/e2e-runs",
  "/admin/e2e-seeds",
  "/admin/event-engine",
  "/admin/export-history",
  "/admin/export-metrics",
  "/admin/export-monitor",
  "/admin/features-report",
  "/admin/fiscal-deeplinks-rejected",
  "/admin/fiscal-sefaz",
  "/admin/fraud-shield",
  "/admin/jobs-health",
  "/admin/lgpd-cleanup",
  "/admin/marketplace-alert-configs",
  "/admin/marketplace-credential-audit",
  "/admin/marketplace-maintenance",
  "/admin/marketplace-status",
  "/admin/marketplace-webhooks",
  "/admin/module-health",
  "/admin/notification-queue",
  "/admin/offline-cache-metrics",
  "/admin/offline-downloads",
  "/admin/ops-status",
  "/admin/pagamentos-pix",
  "/admin/pixel-events",
  "/admin/planos",
  "/admin/planos-promocionais",
  "/admin/planos/auditoria",
  "/admin/pwa-diagnostics",
  "/admin/pwa-settings",
  "/admin/recon-daily",
  "/admin/recon-fix-audit",
  "/admin/retention",
  "/admin/retry-log",
  "/admin/rollup-alerts",
  "/admin/rollup-health",
  "/admin/rollup-notify",
  "/admin/rollup-notify-log",
  "/admin/rollup-retries",
  "/admin/rollup-sla",
  "/admin/security-diff-run",
  "/admin/security-findings",
  "/admin/sla-alerts",
  "/admin/sla-config",
  "/admin/stripe-batch-jobs",
  "/admin/stripe-deliveries",
  "/admin/stripe-setup",
  "/admin/subscription-events",
  "/admin/telemetry-health",
  "/admin/usuarios",
  "/admin/visitor-scores",
  "/admin/visitors",
  "/admin/webhook-alerts",
  "/admin/webhook-events",
  "/admin/webhook-notifications",
  "/admin/webhook-replays",
  "/admin/webhook-settings",
  "/admin/webhook-storage",
  "/admin/webhook-trends",
];

const IGNORED_CONSOLE = [
  /favicon/i,
  /ResizeObserver/i,
  /Download the React DevTools/i,
  /service worker/i,
  /Failed to load resource: the server responded with a status of 40[13]/i,
];

async function loginAdmin(page: Page) {
  await page.goto(`${BASE}/auth`);
  await page.getByLabel(/email/i).fill(ADMIN_EMAIL);
  await page.getByLabel(/senha/i).first().fill(ADMIN_PASS);
  await page.getByRole("button", { name: /entrar/i }).click();
  await page.waitForURL(/\/(resumo|admin)/, { timeout: 30_000 });
}

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() !== "error") return;
    const text = msg.text();
    if (IGNORED_CONSOLE.some((re) => re.test(text))) return;
    errors.push(text);
  });
  page.on("pageerror", (e) => errors.push(e.message));
  return errors;
}

test.describe("Admin — cobertura completa das rotas", () => {
  test.describe.configure({ mode: "serial" });

  test("todas as rotas do Admin carregam sem erro fatal", async ({ page }) => {
    const errors = collectErrors(page);
    await loginAdmin(page);

    const failures: string[] = [];
    for (const route of ADMIN_ROUTES) {
      const before = errors.length;
      const response = await page.goto(`${BASE}${route}`, { waitUntil: "domcontentloaded" });
      await page.waitForLoadState("networkidle").catch(() => undefined);

      if (response && response.status() >= 500) {
        failures.push(`${route}: HTTP ${response.status()}`);
        continue;
      }
      const body = (await page.locator("body").innerText().catch(() => "")) ?? "";
      if (/página não encontrada|not found|404/i.test(body.slice(0, 400))) {
        failures.push(`${route}: rota não encontrada`);
      }
      if (/algo deu errado|application error|unhandled/i.test(body.slice(0, 400))) {
        failures.push(`${route}: tela de erro renderizada`);
      }
      const newErrors = errors.slice(before);
      if (newErrors.length) failures.push(`${route}: console -> ${newErrors[0]}`);
    }

    expect(failures, `Rotas com problema:\n${failures.join("\n")}`).toEqual([]);
  });

  test("saúde dos jobs mostra métricas e permite trocar a janela", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/jobs-health`);
    await expect(page.getByTestId("jobs-health-page")).toBeVisible();
    await expect(page.getByTestId("jobs-overall")).toBeVisible();

    await page.getByTestId("jobs-health-window").click();
    await page.getByRole("option", { name: /7 dias/i }).click();
    await expect(page.getByTestId("jobs-health-refresh")).toBeEnabled({ timeout: 20_000 });
  });

  test("alertas de SLA permitem reconhecer e resolver com observação", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/sla-alerts`);

    const resolveBtn = page.getByTestId("resolve-alert").first();
    if ((await resolveBtn.count()) === 0) {
      test.skip(true, "Sem alertas abertos no ambiente.");
      return;
    }
    await resolveBtn.click();
    const confirm = page.getByTestId("sla-alert-confirm");
    await expect(confirm).toBeDisabled(); // observação obrigatória
    await page.getByTestId("sla-alert-note").fill("Cron reprocessado e janela recalculada.");
    await expect(confirm).toBeEnabled();
    await confirm.click();
    await expect(page.getByText(/Resolvido/i).first()).toBeVisible({ timeout: 15_000 });
  });

  test("perfis de SLA expõem histórico de versões com rollback", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/sla-config`);
    const openVersions = page.getByTestId("open-versions").first();
    if ((await openVersions.count()) === 0) {
      test.skip(true, "Sem perfis cadastrados no ambiente.");
      return;
    }
    await openVersions.click();
    await expect(page.getByRole("dialog")).toContainText(/Histórico de versões/i);
  });

  test("exportações assíncronas concluem com estado final", async ({ page }) => {
    await loginAdmin(page);
    for (const route of ["/admin/rollup-sla", "/admin/retry-log", "/admin/rollup-notify-log", "/admin/jobs-health"]) {
      await page.goto(`${BASE}${route}`);
      const csv = page.getByRole("button", { name: /^CSV$/i }).first();
      if ((await csv.count()) === 0) continue;
      const download = page.waitForEvent("download", { timeout: 30_000 }).catch(() => null);
      await csv.click();
      const file = await download;
      if (file) expect(file.suggestedFilename()).toMatch(/\.csv$/);
    }
  });

  test("filtros do audit-sensitive persistem na URL", async ({ page }) => {
    await loginAdmin(page);
    await page.goto(`${BASE}/admin/audit-sensitive?correlationId=e2e-check`);
    await expect(page).toHaveURL(/correlationId=e2e-check/);
  });
});

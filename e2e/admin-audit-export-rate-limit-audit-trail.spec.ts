/**
 * E2E: bloqueio por rate-limit gera um evento na trilha de auditoria
 * (`admin_sensitive_audit`) com action=`export_rate_limit_blocked` e o
 * `correlation_id` que foi bloqueado.
 */
import { test, expect } from "@playwright/test";
import { installMockAuthRoutes, seedMockSession, MOCK_ENABLED } from "./support/mock-auth";

test("rate-limit bloqueado registra evento com correlation_id na trilha", async ({ page, context }) => {
  test.skip(!MOCK_ENABLED, "Requer E2E_MOCK_AUTH=1");
  await installMockAuthRoutes(context);
  await seedMockSession(page);
  await page.goto("/admin/audit-sensitive");

  // Injeta um mock do `check_export_rate_limit` que retorna bloqueado, e
  // dispara `runAuditedExport` diretamente para observar o efeito no
  // `admin-audit` (localStorage) — mesma origem/mesmo bundle.
  const capturedCorr = await page.evaluate(async () => {
    const { runAuditedExport } = await import("/src/lib/export-audit-client.ts");
    // Stub do RPC via monkey-patch do helper interno:
    const mod = await import("/src/lib/export-audit.functions.ts");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (mod as any).checkExportRateLimit = async () => ({
      allowed: false,
      attempts: 10,
      maxAttempts: 10,
      windowSeconds: 60,
      retryAfterSeconds: 30,
    });
    const res = await runAuditedExport({
      format: "csv",
      route: "/admin/audit-sensitive",
      scope: "all-filtered",
      filters: { synthetic: true },
      perform: async () => ({ rowCount: 0 }),
    });
    return res.correlationId;
  });

  expect(capturedCorr).toMatch(/^exp_/);

  // Trilha local (mesma que o painel /admin/audit-sensitive lê como cache).
  const trail = await page.evaluate(() => {
    const raw = window.localStorage.getItem("neertracker.admin.sensitive.log");
    return raw ? JSON.parse(raw) : [];
  });
  const hit = (trail as Array<{ action: string; details: string; target: string }>).find(
    (e) => e.action === "export_rate_limit_blocked" && e.details.includes(capturedCorr!),
  );
  expect(hit, "evento export_rate_limit_blocked deve existir para o correlation_id bloqueado").toBeTruthy();
  expect(hit!.target).toBe("csv");
  expect(hit!.details).toMatch(/retry_after=30s/);

  // O painel de auditoria mostra a linha filtrando por action e correlation_id.
  await page.reload();
  await page.getByTestId("audit-filter-correlation").fill(capturedCorr!);
  await expect(page.getByTestId("audit-filtered-count-value")).toHaveText(/^[1-9]/);
});

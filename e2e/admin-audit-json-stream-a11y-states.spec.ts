/**
 * E2E: a11y do estado de erro do stream JSON — valida atributos ARIA em
 * três cenários: sucesso (sem alert), fallback (aviso via toast + sem alert
 * persistente) e falha (role=alert, aria-live=assertive, aria-atomic=true,
 * aria-describedby resolvendo para descrição legível e foco no botão retry).
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";

async function seed(page: import("@playwright/test").Page, n: number, opts?: { forceFail?: boolean; forceLimit?: number }) {
  await page.addInitScript(
    ({ key, n, forceFail, forceLimit }) => {
      const now = Date.now();
      const items = [] as unknown[];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(4, "0")}`,
          action: "export_success",
          actorId: null,
          actorEmail: "admin@test.local",
          target: `integ_${i % 3}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
      if (forceFail) (window as unknown as { __forceExportFailure?: string }).__forceExportFailure = "json";
      if (typeof forceLimit === "number") {
        (globalThis as unknown as { __auditStreamPayloadLimit?: number }).__auditStreamPayloadLimit = forceLimit;
      }
    },
    { key: KEY, n, forceFail: !!opts?.forceFail, forceLimit: opts?.forceLimit ?? null },
  );
}

test("sucesso do stream JSON não expõe alerta de erro", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 200);
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  await dlPromise;
  await expect(page.getByTestId("audit-json-stream-error")).toHaveCount(0);
});

test("fallback do stream JSON emite CSV e não deixa alerta persistente", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  // Limite absurdamente baixo → força fallback para CSV síncrono.
  await seed(page, 300, { forceLimit: 128 });
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const dlPromise = page.waitForEvent("download", { timeout: 30_000 });
  await page.getByTestId("audit-export-json").click();
  const dl = await dlPromise;
  expect(dl.suggestedFilename()).toMatch(/\.fallback\.csv$/);
  await expect(page.getByTestId("audit-json-stream-error")).toHaveCount(0);
});

test("falha do stream JSON expõe ARIA correto e foca o retry", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");
  await seed(page, 300, { forceFail: true });
  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  await page.getByTestId("audit-export-json").click();
  const err = page.getByTestId("audit-json-stream-error");
  await expect(err).toBeVisible({ timeout: 10_000 });

  await expect(err).toHaveAttribute("role", "alert");
  await expect(err).toHaveAttribute("aria-live", "assertive");
  await expect(err).toHaveAttribute("aria-atomic", "true");
  await expect(err).toHaveAttribute("aria-describedby", "audit-json-stream-error-desc");

  // A descrição referida por aria-describedby existe e tem texto legível.
  const descText = await page.locator("#audit-json-stream-error-desc").innerText();
  expect(descText.length).toBeGreaterThan(10);

  // Foco automático no botão "Tentar novamente".
  await expect.poll(async () =>
    page.evaluate(() =>
      (document.activeElement as HTMLElement | null)?.getAttribute("data-testid") ?? null,
    ),
  ).toBe("audit-json-stream-retry");

  // O botão retry também referencia a descrição do erro para leitores de tela.
  await expect(page.getByTestId("audit-json-stream-retry")).toHaveAttribute(
    "aria-describedby",
    "audit-json-stream-error-desc",
  );
});

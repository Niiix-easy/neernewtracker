/**
 * E2E: dois usuários autenticados simultâneos disparam exports em paralelo.
 * Valida que os correlationIds NÃO se misturam entre sessões e que o
 * conteúdo do arquivo baixado de cada sessão corresponde exclusivamente
 * aos dados semeados naquela sessão (sem cross-talk de payloads).
 *
 * Usamos dois BrowserContexts isolados (cookies e storage separados) com
 * seeds distintos em localStorage. Cada contexto vê seu próprio dataset e
 * emite sua própria telemetria em `window.__nertrackerTelemetry`.
 */
import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
type TEvent = { event: string; context?: Record<string, unknown> };

async function seedFor(page: Page, tag: string, n: number) {
  await page.addInitScript(
    ({ key, tag, n }) => {
      const now = Date.now();
      const items: unknown[] = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `${tag}_corr_${i}`,
          action: "export_success",
          actorId: null,
          actorEmail: `${tag}-admin@test.local`,
          target: `integ_${tag}_${i}`,
          targetType: "integration",
          details: `payload-${tag}-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, tag, n },
  );
}

async function readTelemetry(page: Page): Promise<TEvent[]> {
  return page.evaluate(
    () =>
      ((window as unknown as { __nertrackerTelemetry?: TEvent[] })
        .__nertrackerTelemetry ?? []) as TEvent[],
  );
}

test("Exports em paralelo em duas sessões não misturam correlationId nem conteúdo", async ({
  browser,
}) => {
  test.setTimeout(120_000);

  const ctxA: BrowserContext = await browser.newContext();
  const ctxB: BrowserContext = await browser.newContext();
  const pageA = await ctxA.newPage();
  const pageB = await ctxB.newPage();

  await loginAdminOrMock(pageA, "");
  await loginAdminOrMock(pageB, "");
  await seedFor(pageA, "alpha", 300);
  await seedFor(pageB, "beta", 300);

  await Promise.all([
    pageA.goto("/admin/audit-sensitive"),
    pageB.goto("/admin/audit-sensitive"),
  ]);
  await pageA.getByTestId("audit-filtered-count-value").waitFor();
  await pageB.getByTestId("audit-filtered-count-value").waitFor();

  // Dispara CSV em paralelo nas duas sessões.
  const [dlA, dlB] = await Promise.all([
    (async () => {
      const p = pageA.waitForEvent("download", { timeout: 30_000 });
      await pageA.getByTestId("audit-export-csv").click();
      return p;
    })(),
    (async () => {
      const p = pageB.waitForEvent("download", { timeout: 30_000 });
      await pageB.getByTestId("audit-export-csv").click();
      return p;
    })(),
  ]);

  await pageA.getByTestId("audit-csv-stream-success").waitFor({ timeout: 15_000 });
  await pageB.getByTestId("audit-csv-stream-success").waitFor({ timeout: 15_000 });

  const cidA = (await pageA
    .getByTestId("audit-csv-stream-success-correlation")
    .innerText()).match(/correlationId=([\w:-]+)/)![1];
  const cidB = (await pageB
    .getByTestId("audit-csv-stream-success-correlation")
    .innerText()).match(/correlationId=([\w:-]+)/)![1];

  expect(cidA).not.toBe(cidB);
  expect(dlA.suggestedFilename()).toContain("cid-");
  expect(dlB.suggestedFilename()).toContain("cid-");
  expect(dlA.suggestedFilename()).not.toBe(dlB.suggestedFilename());

  // Conteúdos disjuntos: o arquivo de A contém apenas payloads "alpha"
  // e nenhum "beta"; recíproco vale para B.
  const pathA = await dlA.path();
  const pathB = await dlB.path();
  expect(pathA).toBeTruthy();
  expect(pathB).toBeTruthy();
  const bufA = await readFile(pathA!, "utf8");
  const bufB = await readFile(pathB!, "utf8");
  expect(bufA).toContain("payload-alpha-");
  expect(bufA).not.toContain("payload-beta-");
  expect(bufB).toContain("payload-beta-");
  expect(bufB).not.toContain("payload-alpha-");

  // Telemetria isolada: cids de A não aparecem no window de B e vice-versa.
  const evA = await readTelemetry(pageA);
  const evB = await readTelemetry(pageB);
  const cidsA = new Set(
    evA.map((e) => String(e.context?.correlationId ?? "")).filter(Boolean),
  );
  const cidsB = new Set(
    evB.map((e) => String(e.context?.correlationId ?? "")).filter(Boolean),
  );
  expect(cidsA.has(cidA)).toBe(true);
  expect(cidsB.has(cidB)).toBe(true);
  expect(cidsA.has(cidB)).toBe(false);
  expect(cidsB.has(cidA)).toBe(false);

  await ctxA.close();
  await ctxB.close();
});

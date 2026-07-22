/**
 * E2E — força truncamento longo do filename e verifica:
 *  • Sufixo `~<hash7>` aparece SOMENTE quando ocorre truncamento
 *  • Filenames curtos não recebem sufixo
 *  • Filtros diferentes com prefixo compartilhado geram filenames distintos
 *    (sem colisão) por conta do hash determinístico
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;
const SUFFIX = /~[a-z0-9]{7}\.(csv|json|pdf)$/;

async function download(page: import("@playwright/test").Page, testid: string) {
  const btn = page.locator(`[data-testid="${testid}"]`);
  const [dl] = await Promise.all([page.waitForEvent("download"), btn.click()]);
  const name = dl.suggestedFilename();
  return name;
}

async function openDrawerWith(
  page: import("@playwright/test").Page,
  jobId: string,
  reasons: string[],
) {
  const url = new URL(`${BASE}/admin/audit-sensitive`);
  url.searchParams.set("bgcsvjob", jobId);
  url.searchParams.set("bgcsvps", "25");
  url.searchParams.set("bgcsvfrom", "2025-03-01");
  url.searchParams.set("bgcsvto", "2025-03-31");
  for (const r of reasons) url.searchParams.append("bgcsvreason", r);
  await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
    timeout: 15_000,
  });
}

test.describe("bg-csv — sufixo ~hash de truncamento (estabilidade + colisão)", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("filename curto: SEM sufixo ~hash; longo: COM sufixo ~hash", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    // A) input curto — sem truncamento
    await openDrawerWith(page, "short-job-1", ["timeout"]);
    const shortName = await download(page, "bg-csv-job-agg-export-summary-json");
    expect(shortName).not.toMatch(FORBIDDEN);
    expect(shortName.endsWith(".json")).toBe(true);
    expect(shortName, "curto não deve ter sufixo ~hash").not.toMatch(SUFFIX);
    expect(shortName.length).toBeLessThanOrEqual(200);

    // B) input longo — força truncamento
    const longJob = "e2e-trunc-" + "a".repeat(220) + "/*?" + Date.now();
    const longReasons = Array.from({ length: 12 }, (_, i) =>
      `very-long-reason-name-${i}-` + "z".repeat(30),
    );
    await openDrawerWith(page, longJob, longReasons);
    const longName = await download(page, "bg-csv-job-agg-export-summary-json");
    expect(longName).not.toMatch(FORBIDDEN);
    expect(longName.length).toBeLessThanOrEqual(200);
    expect(longName, "longo deve ter sufixo ~hash").toMatch(SUFFIX);
  });

  test("estabilidade: mesmo input → mesmo hash", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = "e2e-stable-" + "s".repeat(220);
    const reasons = ["x".repeat(80), "y".repeat(80), "z".repeat(80)];

    await openDrawerWith(page, jobId, reasons);
    const a = await download(page, "bg-csv-job-agg-export-summary-json");

    await openDrawerWith(page, jobId, reasons);
    const b = await download(page, "bg-csv-job-agg-export-summary-json");

    expect(a).toMatch(SUFFIX);
    expect(b).toMatch(SUFFIX);
    expect(a).toBe(b);
  });

  test("colisão: filtros diferentes com prefixo comum geram nomes distintos", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const commonPrefix = "e2e-collision-" + "p".repeat(220);
    const reasonsA = ["A-" + "q".repeat(60), "shared-reason", "shared-two"];
    const reasonsB = ["B-" + "q".repeat(60), "shared-reason", "shared-two"];

    await openDrawerWith(page, commonPrefix, reasonsA);
    const nameA = await download(page, "bg-csv-job-agg-export-summary-json");

    await openDrawerWith(page, commonPrefix, reasonsB);
    const nameB = await download(page, "bg-csv-job-agg-export-summary-json");

    expect(nameA).toMatch(SUFFIX);
    expect(nameB).toMatch(SUFFIX);
    expect(nameA.length).toBeLessThanOrEqual(200);
    expect(nameB.length).toBeLessThanOrEqual(200);
    expect(nameA, "sem colisão entre filtros distintos").not.toBe(nameB);

    // extensão preservada em ambos
    expect(nameA.endsWith(".json")).toBe(true);
    expect(nameB.endsWith(".json")).toBe(true);
  });
});

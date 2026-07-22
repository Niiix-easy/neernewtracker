/**
 * E2E — Mesmos filtros → filenames sanitizados/truncados CONSISTENTES entre
 * JSON e CSV, e filtros reaplicam após reload.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

async function download(page: import("@playwright/test").Page, testid: string) {
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`[data-testid="${testid}"]`).click(),
  ]);
  return dl.suggestedFilename();
}

test.describe("bg-csv — consistência JSON↔CSV + reload preserva filtros", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("stems iguais entre JSON e CSV; reload mantém filtros", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    // filtros longos com caracteres reservados para exercer sanitização + truncamento
    const jobId = "e2e-consist-" + "j".repeat(200) + '/*?"<>|';
    const reasons = [
      'time"out', "net/err", "db:lock*", "auth?bad", "quota|hit",
      "unknown<>", "very-long-" + "r".repeat(60),
    ];
    const from = "2025-01-01";
    const to = "2025-01-31";

    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobId);
    url.searchParams.set("bgcsvps", "25");
    url.searchParams.set("bgcsvfrom", from);
    url.searchParams.set("bgcsvto", to);
    for (const r of reasons) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const jsonName = await download(page, "bg-csv-job-agg-export-summary-json");
    const csvName = await download(page, "bg-csv-job-agg-export-summary-csv");

    // 1) sem caracteres reservados; extensões corretas
    expect(jsonName).not.toMatch(FORBIDDEN);
    expect(csvName).not.toMatch(FORBIDDEN);
    expect(jsonName.endsWith(".json")).toBe(true);
    expect(csvName.endsWith(".csv")).toBe(true);

    // 2) limites de tamanho
    expect(jsonName.length).toBeLessThanOrEqual(200);
    expect(csvName.length).toBeLessThanOrEqual(200);

    // 3) stem consistente (parte antes da extensão) — mesmos filtros
    const stemJson = jsonName.replace(/\.json$/, "");
    const stemCsv = csvName.replace(/\.csv$/, "");
    expect(stemJson).toBe(stemCsv);

    // 4) sufixo hash de truncamento presente em ambos, se ocorreu truncamento
    const suffix = /~[a-z0-9]{7}$/;
    const jsonTrunc = suffix.test(stemJson);
    const csvTrunc = suffix.test(stemCsv);
    expect(jsonTrunc, "consistência do sufixo ~hash JSON↔CSV").toBe(csvTrunc);

    // 5) reload preserva filtros
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const after = new URL(page.url());
    expect(after.searchParams.get("bgcsvjob")).toBe(jobId);
    expect(after.searchParams.get("bgcsvfrom")).toBe(from);
    expect(after.searchParams.get("bgcsvto")).toBe(to);
    expect(after.searchParams.getAll("bgcsvreason").sort()).toEqual([...reasons].sort());

    // 6) novo download após reload mantém o mesmo filename
    const jsonName2 = await download(page, "bg-csv-job-agg-export-summary-json");
    expect(jsonName2).toBe(jsonName);
  });
});

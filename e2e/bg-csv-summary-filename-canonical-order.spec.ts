/**
 * E2E — Valida que filenames sanitizados/truncados carregam EXATAMENTE os
 * componentes esperados (ordem e rótulos): prefixo `bg-csv-`, `job<8>`, `-r<N>`,
 * `-from<YYYYMMDD>`, `-to<YYYYMMDD>`, sufixo `~<hash7>` só quando truncado.
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;

/**
 * Regex canônica do filename esperado:
 *   bg-csv-job<8chars>-r<N>-from<YYYYMMDD>-to<YYYYMMDD>(~<hash7>)?.<ext>
 * Ordem dos componentes é significativa — mudanças no gerador precisam
 * atualizar esta regex e SUMMARY_REPORT em summary-report-labels.
 */
const CANONICAL = /^bg-csv-job([a-z0-9]{8})-r(\d+)-from(\d{8})-to(\d{8})(~[a-z0-9]{7})?\.(json|csv|pdf)$/;

async function download(page: import("@playwright/test").Page, testid: string) {
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`[data-testid="${testid}"]`).click(),
  ]);
  return dl.suggestedFilename();
}

test.describe("bg-csv — filename: rótulos e ordem canônicos", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("componentes do filename na ordem esperada, sem sufixo quando curto", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = "canonical-job-1234";
    const from = "2025-07-01";
    const to = "2025-07-31";
    const reasons = ["timeout", "network"];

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

    for (const [testid, ext] of [
      ["bg-csv-job-agg-export-summary-json", "json"],
      ["bg-csv-job-agg-export-summary-csv", "csv"],
      ["bg-csv-job-agg-export-summary-pdf", "pdf"],
    ] as const) {
      const name = await download(page, testid);
      expect(name, `${ext}: sem chars reservados`).not.toMatch(FORBIDDEN);
      expect(name.length).toBeLessThanOrEqual(200);

      const m = name.match(CANONICAL);
      expect(m, `${ext}: filename bate com regex canônica → ${name}`).not.toBeNull();
      if (!m) continue;
      const [, job8, rN, fromCompact, toCompact, hash, capturedExt] = m;
      expect(capturedExt).toBe(ext);
      expect(job8).toBe(jobId.slice(0, 8));
      expect(Number(rN)).toBe(reasons.length);
      expect(fromCompact).toBe(from.replace(/-/g, ""));
      expect(toCompact).toBe(to.replace(/-/g, ""));
      // input curto → SEM sufixo ~hash
      expect(hash, `${ext}: sem sufixo quando não trunca`).toBeUndefined();
    }
  });

  test("filename truncado ainda respeita ordem canônica e ganha ~hash", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const jobId = "e2e-canon-trunc-" + "x".repeat(220);
    const reasons = Array.from({ length: 15 }, (_, i) => "reason-" + i + "-" + "z".repeat(30));

    const url = new URL(`${BASE}/admin/audit-sensitive`);
    url.searchParams.set("bgcsvjob", jobId);
    url.searchParams.set("bgcsvps", "25");
    url.searchParams.set("bgcsvfrom", "2025-06-01");
    url.searchParams.set("bgcsvto", "2025-06-30");
    for (const r of reasons) url.searchParams.append("bgcsvreason", r);

    await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
    await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
      timeout: 15_000,
    });

    const name = await download(page, "bg-csv-job-agg-export-summary-json");
    expect(name).not.toMatch(FORBIDDEN);
    expect(name.length).toBeLessThanOrEqual(200);
    // Truncado → ordem preservada até o sufixo `~<hash7>.<ext>`
    expect(name).toMatch(/^bg-csv-job[a-z0-9]{8}-/);
    expect(name).toMatch(/-r\d+-/);
    expect(name).toMatch(/-from\d{8}-to\d{8}/);
    expect(name).toMatch(/~[a-z0-9]{7}\.json$/);
  });
});

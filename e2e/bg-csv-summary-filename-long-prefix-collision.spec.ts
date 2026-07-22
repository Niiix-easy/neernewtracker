/**
 * E2E — Prefixos longos compartilhados, filtros diferentes:
 *  • Filenames truncados são DIFERENTES (sem colisão)
 *  • Sufixo `~<hash7>` só aparece quando ocorre truncamento
 */
import { test, expect } from "@playwright/test";
import { loginAdminOrMock, MOCK_ENABLED } from "./support/mock-auth";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const EMAIL = process.env.TEST_ADMIN_EMAIL ?? process.env.E2E_ADMIN_EMAIL;
const PASS = process.env.TEST_ADMIN_PASSWORD ?? process.env.E2E_ADMIN_PASS;

// eslint-disable-next-line no-control-regex
const FORBIDDEN = /[\\/:*?"<>|\x00-\x1f\x7f]/;
const SUFFIX_TAIL = /~[a-z0-9]{7}\.(json|csv|pdf)$/;

async function openAndDownload(
  page: import("@playwright/test").Page,
  jobId: string,
  reasons: string[],
  testid = "bg-csv-job-agg-export-summary-json",
) {
  const url = new URL(`${BASE}/admin/audit-sensitive`);
  url.searchParams.set("bgcsvjob", jobId);
  url.searchParams.set("bgcsvps", "25");
  url.searchParams.set("bgcsvfrom", "2024-12-01");
  url.searchParams.set("bgcsvto", "2024-12-31");
  for (const r of reasons) url.searchParams.append("bgcsvreason", r);

  await page.goto(url.toString(), { waitUntil: "domcontentloaded" });
  await expect(page.locator('[data-testid="bg-csv-job-agg-drawer"]')).toBeVisible({
    timeout: 15_000,
  });
  const [dl] = await Promise.all([
    page.waitForEvent("download"),
    page.locator(`[data-testid="${testid}"]`).click(),
  ]);
  return dl.suggestedFilename();
}

test.describe("bg-csv — prefixos longos: colisão + sufixo condicional", () => {
  test.skip(!MOCK_ENABLED && (!EMAIL || !PASS),
    "Defina TEST_ADMIN_EMAIL/PASSWORD ou E2E_MOCK_AUTH=1");

  test("dois filtros com prefixo comum longo → filenames distintos", async ({ page }) => {
    await loginAdminOrMock(page, BASE);

    const commonPrefix = "e2e-longprefix-" + "p".repeat(240);
    const setA = [
      commonPrefix + "-suffix-A-" + "a".repeat(60),
      "shared-reason-1",
      "shared-reason-2",
    ];
    const setB = [
      commonPrefix + "-suffix-B-" + "b".repeat(60),
      "shared-reason-1",
      "shared-reason-2",
    ];

    const jobId = "e2e-common-" + "j".repeat(220);

    const nameA = await openAndDownload(page, jobId, setA);
    const nameB = await openAndDownload(page, jobId, setB);

    // sanidade
    expect(nameA).not.toMatch(FORBIDDEN);
    expect(nameB).not.toMatch(FORBIDDEN);
    expect(nameA.length).toBeLessThanOrEqual(200);
    expect(nameB.length).toBeLessThanOrEqual(200);
    expect(nameA.endsWith(".json")).toBe(true);
    expect(nameB.endsWith(".json")).toBe(true);

    // ambos truncados → devem ter sufixo ~hash
    expect(nameA, "truncamento em A").toMatch(SUFFIX_TAIL);
    expect(nameB, "truncamento em B").toMatch(SUFFIX_TAIL);

    // sem colisão apesar do prefixo comum
    expect(nameA).not.toBe(nameB);

    // hash muda entre A e B (7 chars antes de .json)
    const hashA = nameA.match(/~([a-z0-9]{7})\.json$/)?.[1];
    const hashB = nameB.match(/~([a-z0-9]{7})\.json$/)?.[1];
    expect(hashA).toBeTruthy();
    expect(hashB).toBeTruthy();
    expect(hashA).not.toBe(hashB);
  });

  test("filename curto NÃO recebe sufixo ~hash", async ({ page }) => {
    await loginAdminOrMock(page, BASE);
    const name = await openAndDownload(page, "short-x", ["timeout"]);
    expect(name).not.toMatch(FORBIDDEN);
    expect(name.endsWith(".json")).toBe(true);
    expect(name, "curto sem sufixo").not.toMatch(SUFFIX_TAIL);
  });
});

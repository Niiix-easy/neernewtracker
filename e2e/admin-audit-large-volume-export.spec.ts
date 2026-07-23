/**
 * E2E: volume grande em /admin/audit-sensitive com verificação por
 * amostragem determinística (PRNG com seed fixa) usando correlation_id/data-id
 * para cruzar tabela ↔ export.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 5000;
const SEED = 0xC0FFEE;
const SAMPLES = 15;

// PRNG determinístico (mulberry32).
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("export 'todos filtrados' com 5000 eventos: rápido e íntegro (amostragem por seed)", async ({ page }) => {
  test.setTimeout(90_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n }) => {
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        items.push({
          id: `corr_${String(i).padStart(6, "0")}`,
          action: i % 3 === 0 ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 4}@test.local`,
          target: `integ_${i % 8}`,
          targetType: "integration",
          details: `payload-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n: N },
  );

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  const totalText = await page.getByTestId("audit-filtered-count-value").textContent();
  expect(Number(totalText ?? "0")).toBeGreaterThanOrEqual(N);
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  // Dispara export JSON.
  const started = Date.now();
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 60_000 }),
    page.getByTestId("audit-export-json").click(),
  ]);
  const filePath = await download.path();
  if (!filePath) throw new Error("download sem path");
  expect(Date.now() - started).toBeLessThan(45_000);

  const parsed = JSON.parse(await readFile(filePath, "utf8")) as {
    total: number;
    exported: number;
    entries: Array<{ id: string; action: string; actorEmail: string; target: string; createdAt: string }>;
  };
  expect(parsed.total).toBeGreaterThanOrEqual(N);
  expect(parsed.exported).toBeGreaterThanOrEqual(N);
  expect(parsed.entries.length).toBeGreaterThanOrEqual(N);

  const byId = new Map(parsed.entries.map((e) => [e.id, e]));

  // Amostras determinísticas dos N — todos os IDs precisam existir no export.
  const rng = mulberry32(SEED);
  const sampleIdx = new Set<number>();
  while (sampleIdx.size < SAMPLES) sampleIdx.add(Math.floor(rng() * N));
  const sampleIds = [...sampleIdx].map((i) => `corr_${String(i).padStart(6, "0")}`);
  for (const id of sampleIds) {
    expect(byId.has(id)).toBe(true);
  }

  // Amostras visíveis na primeira página — cruza tabela ↔ export por data-id.
  const visible = await page.$$eval(
    '[data-testid="audit-row"]',
    (rows) => rows.slice(0, 10).map((r) => ({
      id: r.getAttribute("data-id") ?? "",
      actor: (r.querySelector('[data-testid="audit-actor"]') as HTMLElement | null)?.textContent?.trim() ?? "",
      target: (r.querySelector('[data-testid="audit-target"]') as HTMLElement | null)?.textContent?.trim() ?? "",
    })),
  );
  expect(visible.length).toBeGreaterThan(0);
  for (const row of visible) {
    const exp = byId.get(row.id);
    expect(exp, `id ${row.id} presente no export`).toBeTruthy();
    expect(exp!.actorEmail).toBe(row.actor);
    expect(exp!.target).toBe(row.target);
  }
});

/**
 * E2E: fallback do export JSON quando payload excede o limite.
 * Força limite pequeno via `window.__auditStreamPayloadLimit` e valida
 * que o CSV resultante contém EXATAMENTE as linhas do escopo "todos
 * filtrados" (respeitando filtro + ordenação), sem itens fora.
 */
import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { loginAdminOrMock } from "./support/mock-auth";

const KEY = "neertracker.admin.sensitive.log";
const N = 300;
const LIMIT_BYTES = 1024; // 1KB — força fallback com qualquer dataset > 1KB.

test("fallback CSV contém somente as linhas filtradas/ordenadas", async ({ page }) => {
  test.setTimeout(60_000);
  await loginAdminOrMock(page, "");

  await page.addInitScript(
    ({ key, n, limit }) => {
      (window as unknown as { __auditStreamPayloadLimit: number })
        .__auditStreamPayloadLimit = limit;
      const now = Date.now();
      const items = [];
      for (let i = 0; i < n; i++) {
        // Metade "keep", metade "drop" — o filtro q=keep restringe ao subconjunto.
        const flavor = i % 2 === 0 ? "keep" : "drop";
        items.push({
          id: `corr_${String(i).padStart(6, "0")}`,
          action: flavor === "keep" ? "export_success" : "app_settings_read",
          actorId: null,
          actorEmail: `admin${i % 3}@test.local`,
          target: `${flavor}_${i}`,
          targetType: "integration",
          details: `payload-${flavor}-${i}`,
          route: "/admin/audit-sensitive",
          createdAt: new Date(now - i * 1000).toISOString(),
        });
      }
      window.localStorage.setItem(key, JSON.stringify(items));
    },
    { key: KEY, n: N, limit: LIMIT_BYTES },
  );

  await page.goto("/admin/audit-sensitive");
  await page.getByTestId("audit-filtered-count-value").waitFor();

  // Aplica filtro que restringe a ~metade das linhas.
  await page.getByTestId("audit-filter-q").fill("keep");
  await page.waitForTimeout(500);

  const totalText = await page.getByTestId("audit-filtered-count-value").textContent();
  const filteredTotal = Number(totalText ?? "0");
  expect(filteredTotal).toBeGreaterThan(0);
  expect(filteredTotal).toBeLessThan(N); // filtro descartou linhas
  await expect(page.getByTestId("audit-csv-page-only")).not.toBeChecked();

  // Dispara export JSON → cai em fallback CSV síncrono.
  const [download] = await Promise.all([
    page.waitForEvent("download", { timeout: 30_000 }),
    page.getByTestId("audit-export-json").click(),
  ]);

  // O arquivo de fallback usa extensão .fallback.csv
  expect(download.suggestedFilename()).toMatch(/\.fallback\.csv$/);
  const filePath = await download.path();
  if (!filePath) throw new Error("download sem path");
  const text = await readFile(filePath, "utf8");

  // Linhas de dados (ignorando preamble com # e header CSV).
  const lines = text.split("\n").filter((l) => l && !l.startsWith("\"#") && !l.startsWith("#"));
  // Primeira linha após filtragem de comentários é o header.
  const header = lines[0];
  expect(header).toContain("timestamp");
  const dataLines = lines.slice(1).filter((l) => l.trim().length > 0);

  // Deve ter EXATAMENTE `filteredTotal` linhas (todas as filtradas/ordenadas).
  expect(dataLines.length).toBe(filteredTotal);

  // Nenhuma linha "drop" deve aparecer.
  for (const line of dataLines) {
    expect(line.includes("drop_")).toBe(false);
    expect(line.includes("keep_")).toBe(true);
  }
});

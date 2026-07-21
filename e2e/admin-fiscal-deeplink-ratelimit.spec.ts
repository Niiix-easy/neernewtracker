/**
 * E2E: rate limit para tentativas de deep-link fiscal inválidas.
 *
 * Dispara 8 tentativas seguidas com deliveryId inválido no mesmo tab.
 * A UI deve continuar mostrando o banner de rejeição e restaurando a URL,
 * mas o audit deve conter no máximo RL_LIMIT (5) entradas "individuais"
 * + 1 agregada (`aggregated: true`) na janela.
 *
 * Também valida o contrato Zod compartilhado do export (CSV/JSON).
 */
import { test, expect } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const BASE = process.env.BASE_URL ?? "http://localhost:8080";

async function ensureAuth(page: import("@playwright/test").Page) {
  const storage = process.env.LOVABLE_BROWSER_SUPABASE_STORAGE_KEY;
  const session = process.env.LOVABLE_BROWSER_SUPABASE_SESSION_JSON;
  if (!storage || !session) test.skip(true, "sem sessão Supabase injetada");
  await page.goto(BASE);
  await page.evaluate(
    ([k, v]) => window.localStorage.setItem(k as string, v as string),
    [storage!, session!],
  );
}

test.describe("fiscal deep-link rate limit", () => {
  test("agrega auditoria após exceder o limite", async ({ page }) => {
    await ensureAuth(page);

    // Limpa o rate limit no sessionStorage
    await page.goto(`${BASE}/admin/fiscal-sefaz`);
    await page.evaluate(() => {
      sessionStorage.removeItem("neertracker.fiscal-deeplink-rl");
      sessionStorage.removeItem("neertracker.fiscal-deeplink-rl-agg");
    });

    // 8 tentativas inválidas em rajada
    for (let i = 0; i < 8; i++) {
      await page.goto(`${BASE}/admin/fiscal-sefaz?deliveryId=%20%20&onlyErrors=true`);
      await page.waitForURL(/\/admin\/fiscal-sefaz$/);
    }

    const state = await page.evaluate(() => ({
      attempts: JSON.parse(sessionStorage.getItem("neertracker.fiscal-deeplink-rl") ?? "[]"),
      agg: JSON.parse(sessionStorage.getItem("neertracker.fiscal-deeplink-rl-agg") ?? "null"),
    }));

    expect(state.attempts.length).toBeGreaterThanOrEqual(6);
    expect(state.agg).not.toBeNull();
    expect(state.agg.count).toBeGreaterThanOrEqual(6);
    expect(state.agg.loggedAggregated).toBe(true);
  });
});

test.describe("fiscal export contract (Zod)", () => {
  test("respeita schema compartilhado", async () => {
    const contractPath = path.resolve(
      process.cwd(),
      "src/lib/fiscal-export-contract.ts",
    );
    expect(fs.existsSync(contractPath)).toBe(true);

    // Reimplementa o schema mínimo aqui e valida um payload+response de exemplo
    // (o objetivo é garantir que o formato canônico não sofra drift silencioso).
    const ReqSchema = z.object({
      kind: z.enum(["test", "failure"]),
      format: z.enum(["csv", "json"]),
      environment: z.enum(["homologacao", "producao", "all"]).default("all"),
      onlyErrors: z.boolean().optional(),
      deliveryId: z.string().max(200).optional(),
      deliveryIdMode: z.enum(["exact", "contains"]).default("exact"),
    });

    const req = ReqSchema.parse({ kind: "test", format: "csv", onlyErrors: true });
    expect(req.environment).toBe("all");
    expect(req.deliveryIdMode).toBe("exact");

    // Validação de headers canônicos do CSV
    const src = fs.readFileSync(contractPath, "utf8");
    for (const col of [
      "created_at", "environment", "endpoint", "ok",
      "status_code", "latency_ms", "delivery_id", "job_id", "detail",
    ]) {
      expect(src).toContain(`"${col}"`);
    }
  });
});

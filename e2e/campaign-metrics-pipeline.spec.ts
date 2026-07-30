/**
 * E2E — pipeline completo Event Engine → Visitor Identity → Campaign Metrics.
 *
 * Ingere eventos normalizados no endpoint público, dispara o rollup diário
 * (mesmo endpoint usado pelo pg_cron) e valida que a resposta reflete os
 * agregados esperados. Requer `E2E_SUPABASE_ANON_KEY` para autorizar o hook;
 * sem ela o teste é pulado (ambientes sem credenciais).
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

const ANON = process.env.E2E_SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? "";
const runId = `e2e-${Date.now().toString(36)}`;
const pixelKey = `e2e-pixel-${runId}`;

async function ingest(request: APIRequestContext, events: unknown[]) {
  return request.post("/api/public/events", {
    data: { events },
    headers: { "content-type": "application/json" },
  });
}

test.describe("Event Engine → Visitor Identity → Campaign Metrics", () => {
  test("ingere eventos normalizados de múltiplas origens", async ({ request }) => {
    const sid = `${runId}-s1`;
    const vid = `${runId}-v1`;
    const res = await ingest(request, [
      {
        key: pixelKey,
        event: "page_view",
        vid,
        sid,
        url: `https://exemplo.com/lp?utm_source=meta&utm_medium=cpc&utm_campaign=${runId}`,
        utm: { utm_source: "meta", utm_medium: "cpc", utm_campaign: runId },
        behavior: { scroll_pct: 40, time_on_page_ms: 12_000 },
      },
      {
        key: pixelKey,
        event: "add_to_cart",
        vid,
        sid,
        url: "https://exemplo.com/produto",
        utm: { utm_source: "meta", utm_medium: "cpc", utm_campaign: runId },
      },
      {
        key: pixelKey,
        event: "purchase",
        vid,
        sid,
        url: "https://exemplo.com/obrigado",
        value: 250,
        currency: "BRL",
        utm: { utm_source: "meta", utm_medium: "cpc", utm_campaign: runId },
      },
    ]);

    expect(res.status(), await res.text()).toBe(202);
    const body = (await res.json()) as { accepted: number };
    expect(body.accepted).toBe(3);
  });

  test("rejeita payload inválido do Event Engine", async ({ request }) => {
    const res = await request.post("/api/public/events", {
      data: { events: [{ event: "sem_key" }] },
      headers: { "content-type": "application/json" },
    });
    expect(res.status()).toBe(400);
  });

  test("hook de rollup exige apikey", async ({ request }) => {
    const res = await request.post("/api/public/hooks/campaign-rollup", { data: { days: 1 } });
    expect(res.status()).toBe(401);
  });

  test("consolida sessões e agrega em campaign_metrics", async ({ request }) => {
    test.skip(!ANON, "defina E2E_SUPABASE_ANON_KEY para rodar o rollup autenticado");

    const sid = `${runId}-s2`;
    const vid = `${runId}-v2`;
    await ingest(request, [
      {
        key: pixelKey,
        event: "page_view",
        vid,
        sid,
        url: `https://exemplo.com/lp?utm_source=google&utm_medium=organic&utm_campaign=${runId}`,
        utm: { utm_source: "google", utm_medium: "organic", utm_campaign: runId },
        behavior: { scroll_pct: 80, time_on_page_ms: 45_000 },
      },
      {
        key: pixelKey,
        event: "purchase",
        vid,
        sid,
        value: 100,
        currency: "BRL",
        utm: { utm_source: "google", utm_medium: "organic", utm_campaign: runId },
      },
    ]);

    const rollup = await request.post("/api/public/hooks/campaign-rollup", {
      data: { days: 1 },
      headers: { "content-type": "application/json", apikey: ANON },
    });

    expect(rollup.status(), await rollup.text()).toBe(200);
    const out = (await rollup.json()) as { ok: boolean; rowsUpserted: number; days: number };
    expect(out.ok).toBe(true);
    expect(out.days).toBe(1);
    // Ao menos as duas combinações origem/meio criadas acima devem existir.
    expect(out.rowsUpserted).toBeGreaterThanOrEqual(2);
  });
});

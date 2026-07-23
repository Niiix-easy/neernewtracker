/**
 * E2E complementar ao `api-catalog-hmac-invalid.spec.ts`:
 * além de validar o status code, verifica que o corpo contém um trecho
 * (regex) característico do erro esperado para cada rota assinada.
 *
 * Fonte de verdade das rotas: `/admin/api-catalog` (auth `signed`).
 */
import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

type Route = {
  method: "GET" | "POST";
  path: string;
  statuses: number[];
  bodySnippet: RegExp;
};

// bodySnippet: qualquer um destes termos indica que o backend rejeitou a
// requisição de forma esperada (assinatura inválida, HMAC ausente, etc.).
const SIGNED_ROUTES: Route[] = [
  { method: "POST", path: "/api/public/payments/webhook?env=sandbox", statuses: [400, 401, 403], bodySnippet: /signature|hmac|invalid|unauthorized|forbidden/i },
  { method: "POST", path: "/api/public/payments/webhook-mock", statuses: [400, 401, 403], bodySnippet: /signature|hmac|invalid|unauthorized|forbidden/i },
  { method: "GET", path: "/api/public/monitors/duplicate-rate", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid/i },
  { method: "POST", path: "/api/public/hooks/evaluate-sales-alerts", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/fiscal-sync", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/lgpd-cleanup", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/marketplace-sync", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/plans-sync", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/retention-cleanup", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/retry-notifications", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
  { method: "POST", path: "/api/public/hooks/security-rescan", statuses: [401, 403], bodySnippet: /unauthorized|forbidden|signature|hmac|invalid|shared/i },
];

async function send(api: APIRequestContext, route: Route) {
  const url = `${BASE}${route.path}`;
  const headers = {
    "content-type": "application/json",
    "stripe-signature": "t=1,v1=deadbeef",
    "x-webhook-signature": "deadbeef-not-a-real-hmac",
    "x-admin-token": "invalid",
    authorization: "Bearer invalid.hmac.token",
  };
  return route.method === "GET"
    ? api.get(url, { headers })
    : api.post(url, { headers, data: JSON.stringify({ probe: true }) });
}

test.describe("HMAC inválido: status + trecho do corpo por rota", () => {
  for (const route of SIGNED_ROUTES) {
    test(`${route.method} ${route.path} → ${route.statuses.join("/")} & body matches`, async () => {
      const api = await pwRequest.newContext();
      const res = await send(api, route);
      const status = res.status();
      const body = await res.text().catch(() => "");
      test.info().annotations.push({
        type: "response",
        description: `${status} — ${body.slice(0, 200)}`,
      });

      expect(
        route.statuses.includes(status),
        `Esperado status ${route.statuses.join("/")}, veio ${status} — corpo: ${body.slice(0, 120)}`,
      ).toBe(true);

      expect(
        route.bodySnippet.test(body),
        `Corpo deve casar ${route.bodySnippet}. Corpo (200 chars): ${body.slice(0, 200)}`,
      ).toBe(true);

      // Não deve vazar chaves/tokens sensíveis no corpo do erro.
      expect(/sb_secret_|SUPABASE_SERVICE_ROLE|sk_live_/.test(body)).toBe(false);

      await api.dispose();
    });
  }
});

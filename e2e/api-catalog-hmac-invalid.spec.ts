/**
 * Verificação E2E que percorre todas as rotas do catálogo com `auth: signed`
 * e confirma que uma assinatura HMAC inválida é rejeitada com 400/401/403,
 * capturando o corpo da resposta para inspeção da mensagem de erro.
 *
 * O teste roda direto contra os endpoints HTTP — não depende do UI logado.
 * Fonte da verdade das rotas: `src/routes/_authenticated/admin.api-catalog.tsx`.
 */
import { test, expect, request as pwRequest, type APIRequestContext } from "@playwright/test";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";

// Espelha as rotas `auth: "signed"` sem parâmetros dinâmicos do catálogo.
const SIGNED_ROUTES: Array<{ method: "GET" | "POST"; path: string; expected: number[] }> = [
  { method: "POST", path: "/api/public/payments/webhook?env=sandbox", expected: [400, 401, 403] },
  { method: "POST", path: "/api/public/payments/webhook-mock", expected: [400, 401, 403] },
  { method: "GET", path: "/api/public/monitors/duplicate-rate", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/evaluate-sales-alerts", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/fiscal-sync", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/lgpd-cleanup", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/marketplace-sync", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/plans-sync", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/retention-cleanup", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/retry-notifications", expected: [401, 403] },
  { method: "POST", path: "/api/public/hooks/security-rescan", expected: [401, 403] },
];

async function send(api: APIRequestContext, method: string, path: string) {
  const url = `${BASE}${path}`;
  const headers = {
    "content-type": "application/json",
    "stripe-signature": "t=1,v1=deadbeef",
    "x-webhook-signature": "deadbeef-not-a-real-hmac",
    "x-admin-token": "invalid",
    authorization: "Bearer invalid.hmac.token",
  };
  const opts = { headers, data: method === "GET" ? undefined : JSON.stringify({ probe: true }) };
  return method === "GET" ? api.get(url, { headers }) : api.post(url, opts);
}

test.describe("HMAC inválido é rejeitado em cada rota assinada", () => {
  for (const route of SIGNED_ROUTES) {
    test(`${route.method} ${route.path} → ${route.expected.join("/")}`, async () => {
      const api = await pwRequest.newContext();
      const res = await send(api, route.method, route.path);
      const status = res.status();
      const body = await res.text().catch(() => "");
      // Anexa detalhes para debug quando falhar.
      test.info().annotations.push({ type: "response", description: `${status} — ${body.slice(0, 200)}` });
      expect(
        route.expected.includes(status),
        `Esperado ${route.expected.join("/")} para ${route.method} ${route.path}, veio ${status}: ${body.slice(0, 120)}`,
      ).toBe(true);
      // Corpo deve indicar erro (JSON com error OU texto contendo palavra-chave).
      const looksLikeError = /error|unauthorized|forbidden|signature|invalid|hmac/i.test(body);
      expect(looksLikeError, `Corpo deveria mencionar erro: ${body.slice(0, 120)}`).toBe(true);
      await api.dispose();
    });
  }
});

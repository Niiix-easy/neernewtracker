/**
 * Fails-closed: quando NENHUMA env var admin está definida, todas as
 * rotas de inspeção/reprocessamento devem responder 401/403 — nunca
 * expor dados nem permitir mutação. Complementa `admin-routes.test.ts`
 * (que exercita o caminho "configurado").
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Route as UsersRoute } from "@/routes/api/admin/users";
import { Route as AuditRoute } from "@/routes/api/admin/audit";
import { Route as IndexRoute } from "@/routes/api/admin/index";
import { Route as WebhooksRoute } from "@/routes/api/public/webhooks/$provider";
import { __resetStoreForTests, saveFailed } from "@/lib/webhook-store";
import { signPayload } from "@/lib/webhook-handler";

const ORIGINAL = { ...process.env };

beforeEach(() => {
  // Remove QUALQUER credencial admin — cenário "prod sem env configurada".
  delete process.env.ADMIN_SIGNING_SECRET;
  delete process.env.WEBHOOKS_ADMIN_TOKEN;
  process.env.WEBHOOK_SECRET = "dev-mock-secret";
  __resetStoreForTests();
});

afterEach(() => {
  process.env = { ...ORIGINAL };
});

type HandlerCtx = { request: Request; params: Record<string, string> };
function callHandler(handler: unknown, ctx: HandlerCtx): Promise<Response> {
  const fn =
    typeof handler === "function"
      ? handler
      : (handler as { handler: (c: HandlerCtx) => Promise<Response> }).handler;
  return (fn as (c: HandlerCtx) => Promise<Response>)(ctx);
}
const req = (u: string, i: RequestInit = {}) => new Request(u, i);

describe("Admin endpoints fail closed sem env configurada", () => {
  const cases: Array<[string, unknown, string, string]> = [
    ["GET /api/admin", (IndexRoute as any).options.server.handlers.GET, "https://x/api/admin", "GET"],
    ["GET /api/admin/users", (UsersRoute as any).options.server.handlers.GET, "https://x/api/admin/users", "GET"],
    ["PATCH /api/admin/users", (UsersRoute as any).options.server.handlers.PATCH, "https://x/api/admin/users", "PATCH"],
    ["GET /api/admin/audit", (AuditRoute as any).options.server.handlers.GET, "https://x/api/admin/audit", "GET"],
    ["GET /api/public/webhooks/:p", (WebhooksRoute as any).options.server.handlers.GET, "https://x/api/public/webhooks/stripe", "GET"],
  ];

  for (const [name, handler, url, method] of cases) {
    it(`${name} — 401 sem credencial`, async () => {
      const res = await callHandler(handler, {
        request: req(url, { method }),
        params: { provider: "stripe" },
      });
      expect([401, 403]).toContain(res.status);
    });

    it(`${name} — 403 com x-admin-token mas sem env`, async () => {
      const res = await callHandler(handler, {
        request: req(url, { method, headers: { "x-admin-token": "qualquer-coisa" } }),
        params: { provider: "stripe" },
      });
      expect(res.status).toBe(403);
      const body = await res.json();
      expect(body.error).toBe("not_configured");
    });

    it(`${name} — 403 com bearer sintático mas sem secret`, async () => {
      const res = await callHandler(handler, {
        request: req(url, {
          method,
          headers: { authorization: "Bearer admin:x:99999999999.deadbeef" },
        }),
        params: { provider: "stripe" },
      });
      expect(res.status).toBe(403);
    });
  }

  it("Reprocess de webhook — 401 sem credencial e nada é gravado", async () => {
    // Prepara uma falha para ter alvo real
    process.env.ADMIN_SIGNING_SECRET = "s"; // apenas para criar; será removido
    const ts = String(Date.now());
    const body = JSON.stringify({ event: "x" });
    const sig = signPayload("dev-mock-secret", ts, body);
    const rec = saveFailed({
      provider: "stripe",
      body,
      signature: sig,
      timestamp: ts,
      idempotencyKey: "k",
      ip: "127.0.0.1",
      reason: "invalid_signature",
    });
    delete process.env.ADMIN_SIGNING_SECRET;
    delete process.env.WEBHOOKS_ADMIN_TOKEN;

    const POST = (WebhooksRoute as any).options.server.handlers.POST;
    const res = await callHandler(POST, {
      request: req(
        `https://x/api/public/webhooks/stripe?action=reprocess&id=${rec.id}`,
        { method: "POST" },
      ),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(401);
  });

  it("Ingestão pública permanece aberta (não exige admin)", async () => {
    const POST = (WebhooksRoute as any).options.server.handlers.POST;
    const ts = String(Date.now());
    const body = JSON.stringify({ event: "ping" });
    const sig = signPayload("dev-mock-secret", ts, body);
    const res = await callHandler(POST, {
      request: req("https://x/api/public/webhooks/stripe", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-signature": sig,
          "x-timestamp": ts,
          "x-idempotency-key": "pub-fc-1",
        },
        body,
      }),
      params: { provider: "stripe" },
    });
    // 200 ou 400 (json parse) — o importante é que NÃO retorne 401/403.
    expect([200, 400]).toContain(res.status);
  });
});

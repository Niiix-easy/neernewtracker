/**
 * Testes de integração das rotas admin — chama os handlers TSR
 * diretamente via `Route.options.server.handlers.<METHOD>`.
 *
 * Valida contrato 401/403/200 do middleware admin em todos os endpoints
 * de inspeção e reprocessamento, incluindo casos de token expirado e
 * assinatura inválida.
 */
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { Route as UsersRoute } from "@/routes/api/admin/users";
import { Route as AuditRoute } from "@/routes/api/admin/audit";
import { Route as IndexRoute } from "@/routes/api/admin/index";
import { Route as WebhooksRoute } from "@/routes/api/public/webhooks/$provider";
import { signAdminToken } from "@/lib/admin-auth.server";
import {
  __resetStoreForTests,
  listFailed,
  saveFailed,
} from "@/lib/webhook-store";
import { signPayload } from "@/lib/webhook-handler";

const ORIGINAL_ENV = { ...process.env };

beforeEach(() => {
  process.env.ADMIN_SIGNING_SECRET = "test-signing-secret";
  process.env.WEBHOOKS_ADMIN_TOKEN = "test-shared-token";
  process.env.WEBHOOK_SECRET = "dev-mock-secret";
  __resetStoreForTests();
});

afterEach(() => {
  process.env = { ...ORIGINAL_ENV };
});

type HandlerCtx = { request: Request; params: Record<string, string>; context?: unknown };

function callHandler(
  handler: unknown,
  ctx: HandlerCtx,
): Promise<Response> {
  // TSR também aceita { handler, middleware } — normaliza aqui.
  const fn =
    typeof handler === "function"
      ? handler
      : (handler as { handler: (c: HandlerCtx) => Promise<Response> }).handler;
  return (fn as (c: HandlerCtx) => Promise<Response>)(ctx);
}

function req(url: string, init: RequestInit = {}) {
  return new Request(url, init);
}

function bearer(sub = "admin-1", ttl?: number) {
  return { authorization: `Bearer ${signAdminToken(sub, ttl)}` };
}

// ---------------- /api/admin ----------------

describe("/api/admin (index)", () => {
  const GET = (IndexRoute as any).options.server.handlers.GET;

  it("401 sem credencial", async () => {
    const res = await callHandler(GET, { request: req("https://x/api/admin"), params: {} });
    expect(res.status).toBe(401);
  });

  it("403 com token errado", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin", { headers: { "x-admin-token": "nope" } }),
      params: {},
    });
    expect(res.status).toBe(403);
  });

  it("200 com bearer válido", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin", { headers: bearer() }),
      params: {},
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.service).toBe("neertracker-admin");
  });

  it("403 com bearer expirado", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin", { headers: bearer("x", -1000) }),
      params: {},
    });
    expect(res.status).toBe(403);
  });
});

// ---------------- /api/admin/users ----------------

describe("/api/admin/users", () => {
  const GET = (UsersRoute as any).options.server.handlers.GET;
  const PATCH = (UsersRoute as any).options.server.handlers.PATCH;

  it("GET 401 sem credencial", async () => {
    const res = await callHandler(GET, { request: req("https://x/api/admin/users"), params: {} });
    expect(res.status).toBe(401);
  });

  it("GET 200 com admin", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin/users", { headers: bearer() }),
      params: {},
    });
    expect(res.status).toBe(200);
  });

  it("PATCH 403 com assinatura inválida", async () => {
    const res = await callHandler(PATCH, {
      request: req("https://x/api/admin/users", {
        method: "PATCH",
        headers: { authorization: "Bearer admin:x:99999999999.deadbeef" },
      }),
      params: {},
    });
    expect(res.status).toBe(403);
  });
});

// ---------------- /api/admin/audit ----------------

describe("/api/admin/audit", () => {
  const GET = (AuditRoute as any).options.server.handlers.GET;

  it("401 sem credencial", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin/audit"),
      params: {},
    });
    expect(res.status).toBe(401);
  });

  it("200 com shared token, respeita paginação", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/admin/audit?page=2&pageSize=5", {
        headers: { "x-admin-token": "test-shared-token" },
      }),
      params: {},
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.page).toBe(2);
    expect(body.pageSize).toBe(5);
  });
});

// ---------------- /api/public/webhooks/:provider ----------------

describe("/api/public/webhooks/:provider (admin surfaces)", () => {
  const GET = (WebhooksRoute as any).options.server.handlers.GET;
  const POST = (WebhooksRoute as any).options.server.handlers.POST;

  it("GET 401 sem credencial", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/public/webhooks/stripe"),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(401);
  });

  it("GET 403 com x-admin-token errado", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/public/webhooks/stripe", {
        headers: { "x-admin-token": "wrong" },
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(403);
  });

  it("GET 403 com bearer expirado", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/public/webhooks/stripe", {
        headers: bearer("admin", -1000),
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(403);
  });

  it("GET 200 com bearer válido, devolve payload", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/public/webhooks/stripe", { headers: bearer() }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.provider).toBe("stripe");
    expect(Array.isArray(body.logs)).toBe(true);
    expect(Array.isArray(body.failed)).toBe(true);
  });

  it("GET ?view=reprocess 200 devolve lista de attempts", async () => {
    const res = await callHandler(GET, {
      request: req("https://x/api/public/webhooks/stripe?view=reprocess", {
        headers: bearer(),
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(Array.isArray(body.attempts)).toBe(true);
  });

  it("POST ?action=reprocess 401 sem credencial", async () => {
    const res = await callHandler(POST, {
      request: req("https://x/api/public/webhooks/stripe?action=reprocess&id=abc", {
        method: "POST",
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(401);
  });

  it("POST ?action=reprocess 400 com token válido mas sem id", async () => {
    const res = await callHandler(POST, {
      request: req("https://x/api/public/webhooks/stripe?action=reprocess", {
        method: "POST",
        headers: bearer(),
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("missing_id");
  });

  it("POST ?action=reprocess 404 quando id não existe", async () => {
    const res = await callHandler(POST, {
      request: req("https://x/api/public/webhooks/stripe?action=reprocess&id=missing", {
        method: "POST",
        headers: bearer(),
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(404);
  });

  it("POST ingestão pública (sem action) não exige admin", async () => {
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
          "x-idempotency-key": "pub-1",
        },
        body,
      }),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(200);
  });

  it("POST ?action=reprocess com admin+id válido: sucesso registra attempt e remove falha", async () => {
    // Registra uma falha manualmente
    const ts = String(Date.now());
    const body = JSON.stringify({ event: "sale.approved" });
    const sig = signPayload("dev-mock-secret", ts, body);
    const rec = saveFailed({
      provider: "stripe",
      body,
      signature: sig,
      timestamp: ts,
      idempotencyKey: "rp-key",
      ip: "127.0.0.1",
      reason: "invalid_signature",
    });

    const res = await callHandler(POST, {
      request: req(
        `https://x/api/public/webhooks/stripe?action=reprocess&id=${rec.id}`,
        { method: "POST", headers: bearer() },
      ),
      params: { provider: "stripe" },
    });
    expect(res.status).toBe(200);
    expect(listFailed().find((f) => f.id === rec.id)).toBeUndefined();
  });
});

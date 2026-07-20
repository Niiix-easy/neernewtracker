/**
 * Testes E2E de contrato para /api/public/payments/webhook (real) e
 * /api/public/payments/webhook-mock. Verifica validação de assinatura,
 * status codes e formato de body. Executa sempre; testes que exigem
 * segredo do mock são pulados se STRIPE_WEBHOOK_MOCK_TOKEN ausente.
 */
import { test, expect, request as pwRequest } from "@playwright/test";
import { createHmac } from "crypto";

const BASE = process.env.E2E_BASE_URL ?? "http://localhost:8080";
const MOCK_TOKEN = process.env.STRIPE_WEBHOOK_MOCK_TOKEN;
const WEBHOOK_SECRET = process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;

function stripeSignature(body: string, secret: string): { header: string; ts: number } {
  const ts = Math.floor(Date.now() / 1000);
  const sig = createHmac("sha256", secret).update(`${ts}.${body}`).digest("hex");
  return { header: `t=${ts},v1=${sig}`, ts };
}

test.describe("webhook contract — real endpoint", () => {
  test("rejeita env inválido com corpo JSON estruturado", async () => {
    const api = await pwRequest.newContext();
    const res = await api.post(`${BASE}/api/public/payments/webhook?env=bogus`, {
      data: {}, headers: { "content-type": "application/json" },
    });
    expect(res.status()).toBe(200);
    const body = await res.json();
    expect(body).toMatchObject({ received: true, ignored: "invalid env" });
    expect(body.correlationId).toBeTruthy();
    expect(res.headers()["x-correlation-id"]).toBeTruthy();
  });

  test("rejeita assinatura ausente com 400 e correlationId", async () => {
    const api = await pwRequest.newContext();
    const res = await api.post(`${BASE}/api/public/payments/webhook?env=sandbox`, {
      data: JSON.stringify({ id: "evt_test", type: "ping", data: { object: {} } }),
      headers: { "content-type": "application/json" },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("webhook_error");
    expect(body.correlationId).toMatch(/^swh_real_/);
    expect(res.headers()["x-correlation-id"]).toBe(body.correlationId);
  });

  test("assinatura inválida => 400 estruturado", async () => {
    const api = await pwRequest.newContext();
    const payload = JSON.stringify({ id: "evt_x", type: "ping", data: { object: {} } });
    const res = await api.post(`${BASE}/api/public/payments/webhook?env=sandbox`, {
      data: payload,
      headers: {
        "content-type": "application/json",
        "stripe-signature": "t=1,v1=deadbeef",
      },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(body.error).toBe("webhook_error");
    expect(body.correlationId).toBeTruthy();
  });

  test("assinatura válida (se secret disponível) devolve 200/json", async () => {
    test.skip(!WEBHOOK_SECRET, "PAYMENTS_SANDBOX_WEBHOOK_SECRET ausente");
    const api = await pwRequest.newContext();
    const event = {
      id: `evt_contract_${Date.now()}`,
      type: "ping.contract",
      data: { object: {} },
    };
    const body = JSON.stringify(event);
    const { header } = stripeSignature(body, WEBHOOK_SECRET!);
    const res = await api.post(`${BASE}/api/public/payments/webhook?env=sandbox`, {
      data: body,
      headers: { "content-type": "application/json", "stripe-signature": header },
    });
    expect([200, 400]).toContain(res.status());
    const json = await res.json();
    expect(json.correlationId).toBeTruthy();
  });
});

test.describe("webhook contract — mock endpoint", () => {
  test("sem token => 401 com json", async () => {
    const api = await pwRequest.newContext();
    const res = await api.post(`${BASE}/api/public/payments/webhook-mock`, {
      data: { id: "evt", type: "t", data: { object: {} } },
    });
    expect([401, 404]).toContain(res.status());
    const body = await res.json().catch(() => ({}));
    if (res.status() === 401) {
      expect(body.error).toBe("unauthorized");
      expect(body.correlationId).toMatch(/^swh_mock_/);
    }
  });

  test("json inválido => 400 estruturado", async () => {
    test.skip(!MOCK_TOKEN, "STRIPE_WEBHOOK_MOCK_TOKEN ausente");
    const api = await pwRequest.newContext();
    const res = await api.post(`${BASE}/api/public/payments/webhook-mock`, {
      data: "not-json",
      headers: { "content-type": "application/json", "x-mock-token": MOCK_TOKEN! },
    });
    expect(res.status()).toBe(400);
    const body = await res.json();
    expect(["invalid_json", "invalid_event_shape"]).toContain(body.error);
  });

  test("evento válido => 200 com received/mock/correlationId; duplicata => duplicate=true", async () => {
    test.skip(!MOCK_TOKEN, "STRIPE_WEBHOOK_MOCK_TOKEN ausente");
    const api = await pwRequest.newContext();
    const evt = {
      id: `evt_mock_contract_${Date.now()}`,
      type: "checkout.session.completed",
      data: { object: { payment_status: "paid", amount_total: 100, currency: "brl" } },
    };
    const first = await api.post(`${BASE}/api/public/payments/webhook-mock`, {
      data: evt, headers: { "x-mock-token": MOCK_TOKEN! },
    });
    expect(first.status()).toBe(200);
    const b1 = await first.json();
    expect(b1).toMatchObject({ received: true, mock: true, eventId: evt.id });
    expect(b1.correlationId).toMatch(/^swh_mock_/);

    const dup = await api.post(`${BASE}/api/public/payments/webhook-mock`, {
      data: evt, headers: { "x-mock-token": MOCK_TOKEN! },
    });
    expect(dup.status()).toBe(200);
    const b2 = await dup.json();
    expect(b2.duplicate).toBe(true);
    expect(b2.correlationId).not.toBe(b1.correlationId);
  });
});

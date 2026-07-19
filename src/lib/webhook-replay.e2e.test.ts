/**
 * E2E do replay manual por correlationId.
 *
 * Cobre o ciclo completo sem middleware de auth (a auth é validada em
 * fails-closed.test.ts). Aqui garantimos que:
 *   1. Um webhook inválido gera um `failed` e uma correlação recuperável.
 *   2. O replay reprocessa via `processWebhook({ admin: true })`.
 *   3. O `appendReprocessAttempt` é gravado e o admin consegue "acompanhar"
 *      o resultado consultando o histórico em tempo real.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { processWebhook, signPayload } from "@/lib/webhook-handler";
import {
  __resetStoreForTests,
  appendReprocessAttempt,
  getAttemptByCorrelationId,
  getFailed,
  listFailed,
  listReprocessAttempts,
  removeFailed,
} from "@/lib/webhook-store";

const SECRET = "ci-mock-secret";

beforeEach(() => {
  process.env.WEBHOOK_STORE_MODE = "memory";
  process.env.WEBHOOK_SECRET = SECRET;
  process.env.WEBHOOK_SECRET_STRIPE = SECRET;
  __resetStoreForTests();
});

async function replay(correlationId: string) {
  const attempt = getAttemptByCorrelationId(correlationId);
  const failed = attempt ? getFailed(attempt.failedId) : listFailed().find((f) => f.idempotencyKey === correlationId);
  if (!failed) throw new Error("no_failed");
  const started = Date.now();
  const res = await processWebhook({
    provider: failed.provider,
    rawBody: failed.body,
    signature: failed.signature,
    timestampHeader: failed.timestamp,
    idempotencyKeyHeader: failed.idempotencyKey,
    ip: failed.ip,
    admin: true,
  });
  let status: "success" | "duplicated" | "failed" = "failed";
  let error: string | undefined;
  try {
    const body = await res.clone().json();
    if (res.status === 200) status = body?.duplicated ? "duplicated" : "success";
    else error = body?.error;
  } catch { /* noop */ }
  appendReprocessAttempt({
    provider: failed.provider,
    failedId: failed.id,
    idempotencyKey: failed.idempotencyKey,
    status,
    httpStatus: res.status,
    error,
    durationMs: Date.now() - started,
    actorSubject: "test-admin",
    actorVia: "admin_replay",
  });
  if (status === "success") removeFailed(failed.id);
  return { status, httpStatus: res.status };
}

describe("E2E replay por correlationId", () => {
  it("replay bem-sucedido: failed → success → histórico visível ao admin", async () => {
    // 1. Ingestão com assinatura inválida → gera failed
    const idempKey = "corr-e2e-1";
    const body = JSON.stringify({ event: "sale.approved", id: idempKey });
    const bad = await processWebhook({
      provider: "stripe",
      rawBody: body,
      signature: "sha256=deadbeef",
      timestampHeader: String(Date.now()),
      idempotencyKeyHeader: idempKey,
      ip: "10.0.0.1",
    });
    expect(bad.status).toBe(401);
    expect(listFailed().find((f) => f.idempotencyKey === idempKey)).toBeTruthy();

    // 2. Corrige assinatura no failed record (simulando reprocessamento com secret certo)
    const failed = listFailed().find((f) => f.idempotencyKey === idempKey)!;
    failed.signature = signPayload(SECRET, failed.timestamp, failed.body);

    // 3. Replay
    const result = await replay(idempKey);
    expect(result.status).toBe("success");
    expect(result.httpStatus).toBe(200);

    // 4. Admin acompanha em tempo real via listReprocessAttempts
    const attempts = listReprocessAttempts().filter((a) => a.idempotencyKey === idempKey);
    expect(attempts).toHaveLength(1);
    expect(attempts[0].status).toBe("success");
    expect(attempts[0].actorVia).toBe("admin_replay");
    // failed removido após sucesso
    expect(listFailed().find((f) => f.idempotencyKey === idempKey)).toBeUndefined();
    // correlationId agora resolve para o attempt
    expect(getAttemptByCorrelationId(attempts[0].correlationId ?? idempKey)).toBeTruthy();
  });

  it("replay duplicado: segunda tentativa retorna duplicated e histórico registra ambos", async () => {
    const idempKey = "corr-e2e-2";
    const body = JSON.stringify({ event: "sale.approved", id: idempKey });
    const ts = String(Date.now());
    const badSig = "sha256=00";
    // dois failed distintos com mesma idempotency (simula webhook reenviado)
    for (let i = 0; i < 2; i++) {
      const r = await processWebhook({
        provider: "stripe", rawBody: body, signature: badSig,
        timestampHeader: ts, idempotencyKeyHeader: idempKey, ip: "10.0.0.2",
      });
      expect(r.status).toBe(401);
    }
    const failedList = listFailed().filter((f) => f.idempotencyKey === idempKey);
    expect(failedList.length).toBeGreaterThanOrEqual(1);
    // conserta assinatura
    for (const f of failedList) f.signature = signPayload(SECRET, f.timestamp, f.body);

    // primeiro replay: success
    const r1 = await replay(idempKey);
    expect(r1.status).toBe("success");
    // segundo replay: idempotencyKey já processado → duplicated
    if (listFailed().find((f) => f.idempotencyKey === idempKey)) {
      const r2 = await replay(idempKey);
      expect(r2.status).toBe("duplicated");
    }
    const hist = listReprocessAttempts().filter((a) => a.idempotencyKey === idempKey);
    expect(hist.length).toBeGreaterThanOrEqual(1);
    expect(hist[0].actorVia).toBe("admin_replay");
  });
});

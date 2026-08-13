/**
 * Testes E2E do fluxo de webhook (in-process, chamando `processWebhook`
 * diretamente com Request/Response reais). Cobre:
 *  - Requisição válida → 200 + log info + idempotência marcada
 *  - HMAC inválido → 401 + log error + entrada em failed store
 *  - Duplicata (mesma idempotency key) → 200 duplicated + log info
 *  - JSON quebrado → 400 + failed store
 *  - Replay (timestamp fora da janela) → 401 + failed store
 *  - Rate limit → 429 após 60 req/min
 *  - Reprocess admin sobre falha registrada
 */
import { describe, it, expect, beforeEach } from "vitest";
import {
  processWebhook,
  signPayload,
  resolveSecret,
} from "@/lib/webhook-handler";
import {
  __resetStoreForTests,
  listFailed,
  listLogs,
  isDuplicate,
} from "@/lib/webhook-store";

const SECRET = "test-webhook-secret";
// resolveSecret é fail-closed: exige segredo configurado no ambiente.
process.env.WEBHOOK_SECRET = SECRET;
const PROVIDER = "stripe";
const IP = "203.0.113.9";

function makeBody(event = "sale.approved", amount = 197) {
  return JSON.stringify({ event, amount, at: new Date().toISOString() });
}

async function readJson(res: Response) {
  return JSON.parse(await res.text());
}

beforeEach(() => {
  __resetStoreForTests();
  expect(resolveSecret(PROVIDER)).toBe(SECRET);
});

describe("webhook flow — happy path", () => {
  it("aceita evento válido, registra log info e marca idempotência", async () => {
    const ts = String(Date.now());
    const body = makeBody();
    const sig = signPayload(SECRET, ts, body);
    const idem = "e2e-key-1";

    const res = await processWebhook({
      provider: PROVIDER,
      rawBody: body,
      signature: sig,
      timestampHeader: ts,
      idempotencyKeyHeader: idem,
      ip: IP,
    });

    expect(res.status).toBe(200);
    const data = await readJson(res);
    expect(data).toEqual({ ok: true, idempotencyKey: idem });
    expect(isDuplicate(idem)).toBe(true);

    const infoLogs = listLogs().filter((l) => l.level === "info");
    expect(infoLogs[0]?.event).toBe("sale.approved");
    expect(infoLogs[0]?.status).toBe(200);
    expect(listFailed()).toHaveLength(0);
  });
});

describe("webhook flow — HMAC inválido", () => {
  it("responde 401, registra log error e guarda em failed store", async () => {
    const ts = String(Date.now());
    const body = makeBody();
    const badSig = signPayload("segredo-errado", ts, body);

    const res = await processWebhook({
      provider: PROVIDER,
      rawBody: body,
      signature: badSig,
      timestampHeader: ts,
      idempotencyKeyHeader: "e2e-bad",
      ip: IP,
    });

    expect(res.status).toBe(401);
    const data = await readJson(res);
    expect(data.error).toBe("invalid_signature");
    expect(data.failedId).toBeTypeOf("string");

    const failed = listFailed();
    expect(failed).toHaveLength(1);
    expect(failed[0].reason).toBe("invalid_signature");

    const errorLog = listLogs().find((l) => l.event === "invalid_signature");
    expect(errorLog?.level).toBe("error");
    expect(errorLog?.status).toBe(401);
    expect(errorLog?.failedId).toBe(failed[0].id);
  });
});

describe("webhook flow — duplicata", () => {
  it("segunda entrega com mesma idempotency key retorna duplicated:true", async () => {
    const ts = String(Date.now());
    const body = makeBody();
    const sig = signPayload(SECRET, ts, body);
    const idem = "dup-key";

    const first = await processWebhook({
      provider: PROVIDER, rawBody: body, signature: sig,
      timestampHeader: ts, idempotencyKeyHeader: idem, ip: IP,
    });
    const second = await processWebhook({
      provider: PROVIDER, rawBody: body, signature: sig,
      timestampHeader: ts, idempotencyKeyHeader: idem, ip: IP,
    });

    expect(first.status).toBe(200);
    expect((await readJson(first)).duplicated).toBeUndefined();
    expect(second.status).toBe(200);
    expect((await readJson(second)).duplicated).toBe(true);

    const dupLog = listLogs().find((l) => l.event === "duplicate");
    expect(dupLog?.idempotencyKey).toBe(idem);
  });
});

describe("webhook flow — falhas de payload/timing", () => {
  it("JSON quebrado retorna 400 e guarda em failed store", async () => {
    const ts = String(Date.now());
    const body = "{not json";
    const sig = signPayload(SECRET, ts, body);

    const res = await processWebhook({
      provider: PROVIDER, rawBody: body, signature: sig,
      timestampHeader: ts, idempotencyKeyHeader: "e2e-broken", ip: IP,
    });
    expect(res.status).toBe(400);
    expect((await readJson(res)).error).toBe("invalid_json");
    expect(listFailed()[0].reason).toBe("invalid_json");
  });

  it("timestamp fora da janela dispara replay protection (401 stale_timestamp)", async () => {
    const ts = String(Date.now() - 10 * 60_000); // 10 min atrás
    const body = makeBody();
    const sig = signPayload(SECRET, ts, body);

    const res = await processWebhook({
      provider: PROVIDER, rawBody: body, signature: sig,
      timestampHeader: ts, idempotencyKeyHeader: "e2e-replay", ip: IP,
    });
    expect(res.status).toBe(401);
    expect((await readJson(res)).error).toBe("stale_timestamp");
    expect(listFailed()[0].reason).toBe("stale_timestamp");
  });
});

describe("webhook flow — rate limit", () => {
  it("bloqueia após 60 requisições/min do mesmo IP", async () => {
    const ts = String(Date.now());
    const body = makeBody();
    const sig = signPayload(SECRET, ts, body);
    let last: Response | undefined;
    for (let i = 0; i < 61; i++) {
      last = await processWebhook({
        provider: PROVIDER, rawBody: body, signature: sig,
        timestampHeader: ts, idempotencyKeyHeader: `rl-${i}`, ip: "198.51.100.1",
      });
    }
    expect(last?.status).toBe(429);
    expect(last?.headers.get("retry-after")).toBeTruthy();
    const rateLog = listLogs().find((l) => l.event === "rate_limited");
    expect(rateLog?.level).toBe("warn");
  });
});

describe("webhook flow — reprocess admin", () => {
  it("permite reprocessar uma falha assinada corretamente ignorando rate/replay", async () => {
    // Registra uma falha por replay
    const ts = String(Date.now() - 10 * 60_000);
    const body = makeBody("sale.approved");
    const sig = signPayload(SECRET, ts, body);
    await processWebhook({
      provider: PROVIDER, rawBody: body, signature: sig,
      timestampHeader: ts, idempotencyKeyHeader: "reproc-1", ip: IP,
    });
    const failed = listFailed();
    expect(failed).toHaveLength(1);

    // Reprocess como admin — pula validação de replay e rate.
    const res = await processWebhook({
      provider: PROVIDER,
      rawBody: failed[0].body,
      signature: failed[0].signature,
      timestampHeader: failed[0].timestamp,
      idempotencyKeyHeader: failed[0].idempotencyKey,
      ip: failed[0].ip,
      admin: true,
    });
    expect(res.status).toBe(200);
    expect(isDuplicate("reproc-1")).toBe(true);

    // Segundo reprocess preserva idempotência.
    const res2 = await processWebhook({
      provider: PROVIDER,
      rawBody: failed[0].body,
      signature: failed[0].signature,
      timestampHeader: failed[0].timestamp,
      idempotencyKeyHeader: failed[0].idempotencyKey,
      ip: failed[0].ip,
      admin: true,
    });
    expect(res2.status).toBe(200);
    expect((await readJson(res2)).duplicated).toBe(true);
  });
});

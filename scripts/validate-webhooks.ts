#!/usr/bin/env bun
/**
 * Script de validação end-to-end de idempotência e rate-limit.
 *
 * Uso:
 *   bun run scripts/validate-webhooks.ts [BASE_URL]
 *
 * BASE_URL padrão: http://localhost:8080
 *
 * Envia:
 *   1. Mesma payload duas vezes → segunda deve retornar `duplicated: true`
 *   2. 70 requisições rápidas → primeiras 60 passam, resto retorna 429
 *
 * Requer:
 *   - WEBHOOK_SECRET_STRIPE (ou WEBHOOK_SECRET) exportado no processo do worker
 *   - Timestamp dentro da janela de ±5min (o script gera automaticamente)
 */
import { createHmac } from "node:crypto";

const BASE = process.argv[2] ?? "http://localhost:8080";
const PROVIDER = "stripe";
const SECRET = process.env.WEBHOOK_SECRET_STRIPE ?? process.env.WEBHOOK_SECRET ?? "dev-mock-secret";

function sign(ts: string, body: string): string {
  return `sha256=${createHmac("sha256", SECRET).update(`${ts}.${body}`).digest("hex")}`;
}

async function send(idempotencyKey: string, body: object) {
  const ts = String(Date.now());
  const raw = JSON.stringify(body);
  const res = await fetch(`${BASE}/api/public/webhooks/${PROVIDER}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-timestamp": ts,
      "x-signature": sign(ts, raw),
      "x-idempotency-key": idempotencyKey,
    },
    body: raw,
  });
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data };
}

async function testIdempotency() {
  console.log("\n▶ Teste 1 — Idempotência");
  const key = `test-idem-${Date.now()}`;
  const body = { event: "sale.approved", id: key, amount: 100 };
  const r1 = await send(key, body);
  const r2 = await send(key, body);
  const ok = r1.status === 200 && r2.status === 200 && r2.data?.duplicated === true;
  console.log(`  1ª: ${r1.status} ${JSON.stringify(r1.data)}`);
  console.log(`  2ª: ${r2.status} ${JSON.stringify(r2.data)}`);
  console.log(ok ? "  ✅ PASSOU" : "  ❌ FALHOU");
  return ok;
}

async function testRateLimit() {
  console.log("\n▶ Teste 2 — Rate limit (70 req)");
  const results: number[] = [];
  for (let i = 0; i < 70; i++) {
    const r = await send(`test-rl-${Date.now()}-${i}`, { event: "sale.approved", i });
    results.push(r.status);
  }
  const ok200 = results.filter((s) => s === 200).length;
  const ok429 = results.filter((s) => s === 429).length;
  console.log(`  200: ${ok200} | 429: ${ok429}`);
  const ok = ok200 <= 60 && ok429 >= 10;
  console.log(ok ? "  ✅ PASSOU" : "  ❌ FALHOU");
  return ok;
}

async function main() {
  console.log(`Base URL: ${BASE}`);
  const a = await testIdempotency();
  const b = await testRateLimit();
  const allOk = a && b;
  console.log(`\n${allOk ? "✅ Todos os testes passaram" : "❌ Algum teste falhou"}`);
  process.exit(allOk ? 0 : 1);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

/**
 * Testes de idempotência e rate-limit persistidos.
 * Rodam em modo demo (memory) — Cloud é validado via scripts de integração.
 */
import { beforeEach, describe, expect, it } from "vitest";
import { __resetStoreForTests } from "@/lib/webhook-store";
import {
  checkRateCloud,
  isDuplicateCloud,
  markProcessedCloud,
  __webhookPersistenceForTests,
} from "@/lib/webhook-persistence.server";

const { DEFAULT_SETTINGS } = __webhookPersistenceForTests;
const RATE_MAX = DEFAULT_SETTINGS.rateMax;

describe("webhook persistence — modo memory", () => {
  beforeEach(() => {
    process.env.WEBHOOK_STORE_MODE = "memory";
    __resetStoreForTests();
  });

  it("idempotência: marca e detecta duplicata consistentemente", async () => {
    expect(await isDuplicateCloud("stripe", "k1")).toBe(false);
    await markProcessedCloud("stripe", "k1");
    expect(await isDuplicateCloud("stripe", "k1")).toBe(true);
    // outra chave permanece livre
    expect(await isDuplicateCloud("stripe", "k2")).toBe(false);
  });

  it("idempotência: chaves diferentes coexistem", async () => {
    for (let i = 0; i < 10; i++) await markProcessedCloud("hotmart", `k${i}`);
    for (let i = 0; i < 10; i++) {
      expect(await isDuplicateCloud("hotmart", `k${i}`)).toBe(true);
    }
    expect(await isDuplicateCloud("hotmart", "novo")).toBe(false);
  });

  it("rate-limit: permite até o teto e bloqueia o excesso por (provider, ip)", async () => {
    const results: boolean[] = [];
    for (let i = 0; i < RATE_MAX + 3; i++) {
      const r = await checkRateCloud("stripe", "1.2.3.4");
      results.push(r.allowed);
    }
    const allowed = results.filter(Boolean).length;
    const blocked = results.filter((x) => !x).length;
    expect(allowed).toBe(RATE_MAX);
    expect(blocked).toBe(3);
  });

  it("rate-limit: buckets separados por IP e por provider", async () => {
    for (let i = 0; i < RATE_MAX; i++) {
      const r = await checkRateCloud("stripe", "1.1.1.1");
      expect(r.allowed).toBe(true);
    }
    // IP diferente — fresco
    const other = await checkRateCloud("stripe", "2.2.2.2");
    expect(other.allowed).toBe(true);
    // Provider diferente — também fresco
    const otherProv = await checkRateCloud("hotmart", "1.1.1.1");
    expect(otherProv.allowed).toBe(true);
  });

  it("rate-limit: reset time é reportado quando bloqueado", async () => {
    for (let i = 0; i < RATE_MAX; i++) await checkRateCloud("kiwify", "9.9.9.9");
    const blocked = await checkRateCloud("kiwify", "9.9.9.9");
    expect(blocked.allowed).toBe(false);
    expect(blocked.resetInMs).toBeGreaterThan(0);
    expect(blocked.resetInMs).toBeLessThanOrEqual(60_000);
  });
});

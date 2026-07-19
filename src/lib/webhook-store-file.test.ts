/**
 * E2E do modo demo com persistência em arquivo (`WEBHOOK_STORE_FILE`).
 *
 * Valida que idempotência, rate-limit, failed queue e histórico
 * sobrevivem a "reinícios" do worker (simulados via `vi.resetModules`
 * + reimportação do módulo).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

let tmpDir: string;
let file: string;

beforeEach(() => {
  tmpDir = mkdtempSync(join(tmpdir(), "wh-store-"));
  file = join(tmpDir, "store.json");
  process.env.WEBHOOK_STORE_FILE = file;
  vi.resetModules();
});

afterEach(() => {
  delete process.env.WEBHOOK_STORE_FILE;
  if (existsSync(tmpDir)) rmSync(tmpDir, { recursive: true, force: true });
  vi.resetModules();
});

// Debounce do persist é 200ms — o test precisa esperar antes de "reiniciar".
const flush = () => new Promise((r) => setTimeout(r, 300));

async function loadStore() {
  return await import("@/lib/webhook-store");
}

describe("Demo mode: file persistence sobrevive a reinícios", () => {
  it("markProcessed persiste entre reinícios (idempotência mantida)", async () => {
    const s1 = await loadStore();
    s1.markProcessed("evt-persist-1");
    expect(s1.isDuplicate("evt-persist-1")).toBe(true);
    await flush();

    // "Reinicia" — descarta módulos e reimporta (hydrate do arquivo).
    vi.resetModules();
    const s2 = await loadStore();
    expect(s2.isDuplicate("evt-persist-1")).toBe(true);
    expect(s2.isDuplicate("evt-outro")).toBe(false);
  });

  it("saveFailed / removeFailed persistem entre reinícios", async () => {
    const s1 = await loadStore();
    const rec = s1.saveFailed({
      provider: "stripe", body: "{}", signature: "sha256=xx", timestamp: "1",
      idempotencyKey: "k-1", ip: "1.1.1.1", reason: "invalid_signature",
    });
    expect(s1.listFailed().some((f) => f.id === rec.id)).toBe(true);
    await flush();

    vi.resetModules();
    const s2 = await loadStore();
    expect(s2.listFailed().some((f) => f.id === rec.id)).toBe(true);

    s2.removeFailed(rec.id);
    await flush();

    vi.resetModules();
    const s3 = await loadStore();
    expect(s3.listFailed().some((f) => f.id === rec.id)).toBe(false);
  });

  it("checkRate persiste buckets — contador continua após reinício", async () => {
    const s1 = await loadStore();
    for (let i = 0; i < 5; i++) s1.checkRate("stripe", "9.9.9.9");
    await flush();

    vi.resetModules();
    const s2 = await loadStore();
    // 5 hits registrados; próxima chamada deve refletir remaining = MAX - 6
    const r = s2.checkRate("stripe", "9.9.9.9");
    expect(r.allowed).toBe(true);
    // MAX = 60 → após reinício + 1 chamada, remaining = 60 - 6 = 54
    expect(r.remaining).toBe(54);
  });

  it("appendReprocessAttempt sobrevive a reinício (histórico consistente)", async () => {
    const s1 = await loadStore();
    const rec = s1.appendReprocessAttempt({
      provider: "stripe", failedId: "fx", idempotencyKey: "kx",
      status: "success", httpStatus: 200, durationMs: 12, actorVia: "admin_replay",
    });
    expect(s1.getAttemptByCorrelationId(rec.correlationId)).toBeTruthy();
    await flush();

    vi.resetModules();
    const s2 = await loadStore();
    expect(s2.getAttemptByCorrelationId(rec.correlationId)).toBeTruthy();
    expect(s2.listReprocessAttempts()[0]?.status).toBe("success");
  });
});

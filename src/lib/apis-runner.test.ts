/**
 * Testes do runner abortável. Cobrem:
 * - abort antes do início: nenhuma checagem executa.
 * - abort no meio: checagens seguintes não executam e onSample não é chamado.
 * - conclusão normal: todas as chaves emitem amostras.
 */
import { describe, it, expect, vi } from "vitest";
import { runAbortableChecks } from "./apis-runner";
import type { Sample } from "./api-status-history";

describe("runAbortableChecks", () => {
  it("não executa nada quando signal já está abortado", async () => {
    const controller = new AbortController();
    controller.abort();
    const check = vi.fn(async () => ({ status: "ok" as const, latencyMs: 1 }));
    const onSample = vi.fn();
    const res = await runAbortableChecks(["a", "b"], check, onSample, controller.signal);
    expect(res.aborted).toBe(true);
    expect(check).not.toHaveBeenCalled();
    expect(onSample).not.toHaveBeenCalled();
  });

  it("interrompe geração de eventos após abort no meio da execução", async () => {
    const controller = new AbortController();
    const seen: string[] = [];
    const check = vi.fn(async (key: string) => {
      seen.push(key);
      if (key === "b") controller.abort();
      return { status: "ok" as const, latencyMs: 1 };
    });
    const samples: Sample[] = [];
    const res = await runAbortableChecks(
      ["a", "b", "c", "d"],
      check,
      (_k, s) => samples.push(s),
      controller.signal,
    );
    expect(res.aborted).toBe(true);
    expect(seen).toEqual(["a", "b"]);
    // "b" abortou dentro da própria checagem: onSample não pode disparar para b.
    expect(samples).toHaveLength(1);
    expect(res.completed).toEqual(["a"]);
  });

  it("emite amostra para todas as chaves quando não abortado", async () => {
    const controller = new AbortController();
    const check = vi.fn(async () => ({ status: "ok" as const, latencyMs: 2 }));
    const samples: Sample[] = [];
    const res = await runAbortableChecks(
      ["a", "b", "c"],
      check,
      (_k, s) => samples.push(s),
      controller.signal,
    );
    expect(res.aborted).toBe(false);
    expect(res.completed).toEqual(["a", "b", "c"]);
    expect(samples).toHaveLength(3);
  });
});

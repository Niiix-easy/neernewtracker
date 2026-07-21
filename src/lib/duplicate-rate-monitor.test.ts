/**
 * Testes do monitor de taxa de duplicatas do webhook Stripe.
 * Cobrem:
 *   - cálculo da taxa e disparo do alerta (threshold)
 *   - janela deslizante (`window` limita quantos rows são considerados)
 *   - filtro por correlation_id (prefixo) propagado ao fetch e ao result
 *   - overrides não disparam quando taxa fica abaixo do limite
 *   - notify não é chamado quando triggered=false
 */
import { describe, it, expect, vi } from "vitest";
import { checkDuplicateRate, type EventRow } from "./duplicate-rate-monitor.server";

function row(id: string, duplicate: boolean, corr = `c_${id}`): EventRow {
  return {
    stripe_event_id: id,
    correlation_id: corr,
    duplicate,
    created_at: new Date().toISOString(),
  };
}

describe("checkDuplicateRate", () => {
  it("dispara alerta e coleta samples quando taxa > threshold", async () => {
    const rows = [
      row("e1", true), row("e2", true), row("e3", true),
      row("e4", false), row("e5", false),
    ];
    const notify = vi.fn(async () => {});
    const res = await checkDuplicateRate({
      window: 5, threshold: 0.5, skipDbConfig: true,
      fetchRows: async () => rows, notify,
    });
    expect(res.duplicates).toBe(3);
    expect(res.rate).toBeCloseTo(0.6);
    expect(res.triggered).toBe(true);
    expect(res.sampleEventIds).toEqual(["e1", "e2", "e3"]);
    expect(res.sampleCorrelationIds).toEqual(["c_e1", "c_e2", "c_e3"]);
    expect(notify).toHaveBeenCalledOnce();
  });

  it("não dispara quando taxa == threshold (estritamente maior)", async () => {
    const notify = vi.fn(async () => {});
    const res = await checkDuplicateRate({
      window: 4, threshold: 0.5, skipDbConfig: true,
      fetchRows: async () => [row("a", true), row("b", true), row("c", false), row("d", false)],
      notify,
    });
    expect(res.rate).toBe(0.5);
    expect(res.triggered).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("não dispara em janela vazia (rate=0, triggered=false)", async () => {
    const notify = vi.fn(async () => {});
    const res = await checkDuplicateRate({
      window: 10, threshold: 0, skipDbConfig: true,
      fetchRows: async () => [], notify,
    });
    expect(res.window).toBe(0);
    expect(res.rate).toBe(0);
    expect(res.triggered).toBe(false);
    expect(notify).not.toHaveBeenCalled();
  });

  it("propaga o parâmetro window para o fetchRows (janela deslizante)", async () => {
    const fetchRows = vi.fn(async (limit: number) =>
      Array.from({ length: Math.min(limit, 3) }, (_, i) => row(`e${i}`, i === 0)),
    );
    const res = await checkDuplicateRate({
      window: 50, threshold: 0.9, skipDbConfig: true, fetchRows,
    });
    expect(fetchRows).toHaveBeenCalledWith(50, undefined);
    expect(res.window).toBe(3); // reflete rows retornados, não o pedido
  });

  it("propaga o filtro correlationIdPrefix ao fetch e ao resultado", async () => {
    const fetchRows = vi.fn(async (_limit: number, prefix?: string) => {
      // simula filtro real: apenas rows com corr começando pelo prefixo
      const base = [row("e1", true, "swh_real_a"), row("e2", true, "swh_mock_b"), row("e3", false, "swh_real_c")];
      return prefix ? base.filter((r) => r.correlation_id?.startsWith(prefix)) : base;
    });
    const res = await checkDuplicateRate({
      window: 100, threshold: 0.4, skipDbConfig: true,
      correlationIdPrefix: "swh_real_", fetchRows,
    });
    expect(fetchRows).toHaveBeenCalledWith(100, "swh_real_");
    expect(res.correlationFilter).toBe("swh_real_");
    expect(res.window).toBe(2);
    expect(res.duplicates).toBe(1);
    expect(res.sampleCorrelationIds).toEqual(["swh_real_a"]);
  });

  it("usa overrides explícitos por cima de env/db", async () => {
    process.env.DUPLICATE_ALERT_WINDOW = "999";
    process.env.DUPLICATE_ALERT_THRESHOLD = "0.99";
    const res = await checkDuplicateRate({
      window: 2, threshold: 0.1, skipDbConfig: true,
      fetchRows: async () => [row("a", true), row("b", false)],
      notify: async () => {},
    });
    expect(res.threshold).toBe(0.1);
    expect(res.rate).toBe(0.5);
    expect(res.triggered).toBe(true);
    delete process.env.DUPLICATE_ALERT_WINDOW;
    delete process.env.DUPLICATE_ALERT_THRESHOLD;
  });
});

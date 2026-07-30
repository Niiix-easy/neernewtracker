/**
 * Testes do módulo de limites de alerta por perfil e canal.
 * Foco de segurança: o "teste imediato" só pode rodar para admin.
 */
import { describe, it, expect, vi } from "vitest";
import {
  buildThresholdTestAlert,
  thresholdFor,
  ThresholdProfileSchema,
  TestAlertSchema,
  type ThresholdProfileRow,
} from "./alert-threshold-profiles";
import { runThresholdAlertTest } from "./alert-threshold-profiles.server";
import type { SupabaseRoleClient } from "./admin-check";

const ROW: ThresholdProfileRow = {
  id: "11111111-1111-4111-8111-111111111111",
  profile: "privilege",
  channel: "webhook",
  rate_limited_pct: 10,
  truncated_pct: 15,
  streaming_failures: 3,
  window_minutes: 60,
  min_volume: 10,
  enabled: true,
};

function client(isAdmin: boolean | null, err?: string): SupabaseRoleClient {
  return {
    rpc: vi.fn().mockResolvedValue({
      data: isAdmin,
      error: err ? { message: err } : null,
    }),
  };
}

function deps(row: ThresholdProfileRow | null = ROW) {
  const dispatch = vi.fn().mockResolvedValue({ dispatched: ["webhook"] });
  return {
    dispatch,
    loadRow: vi.fn().mockResolvedValue(row),
    now: () => 1_700_000_000_000,
  };
}

describe("thresholds — validação", () => {
  it("aceita uma linha válida", () => {
    expect(ThresholdProfileSchema.parse(ROW).profile).toBe("privilege");
  });

  it("rejeita perfil/canal fora do domínio e percentuais inválidos", () => {
    expect(() => ThresholdProfileSchema.parse({ ...ROW, profile: "root" })).toThrow();
    expect(() => ThresholdProfileSchema.parse({ ...ROW, channel: "sms" })).toThrow();
    expect(() => ThresholdProfileSchema.parse({ ...ROW, rate_limited_pct: 140 })).toThrow();
    expect(() => TestAlertSchema.parse({ profile: "admin", channel: "x" })).toThrow();
  });

  it("thresholdFor devolve o valor da métrica escolhida", () => {
    expect(thresholdFor(ROW, "export_rate_limited_pct")).toBe(10);
    expect(thresholdFor(ROW, "export_truncated_pct")).toBe(15);
    expect(thresholdFor(ROW, "export_streaming_failures")).toBe(3);
  });

  it("mensagem de teste inclui perfil, canal, limite e correlação", () => {
    const a = buildThresholdTestAlert(
      ROW,
      { profile: "privilege", channel: "webhook", metric: "export_truncated_pct" },
      "corr-1",
    );
    expect(a.subject).toContain("privilege");
    expect(a.body).toContain("Limite configurado: 15");
    expect(a.body).toContain("corr-1");
    expect(a.metric).toBe("export_truncated_pct_test");
  });
});

describe("teste imediato — autorização", () => {
  const input = {
    profile: "privilege" as const,
    channel: "webhook" as const,
    metric: "export_rate_limited_pct" as const,
  };

  it("admin consegue disparar e a correlação é propagada", async () => {
    const d = deps();
    const res = await runThresholdAlertTest(client(true), "admin-1", input, d);
    expect(res.ok).toBe(true);
    expect(d.dispatch).toHaveBeenCalledTimes(1);
    expect(d.dispatch.mock.calls[0][0].correlationId).toBe(res.correlationId);
    expect(res.dispatched).toEqual(["webhook"]);
  });

  it("usuário comum recebe Forbidden e NADA é disparado", async () => {
    const d = deps();
    await expect(runThresholdAlertTest(client(false), "u1", input, d)).rejects.toThrow("Forbidden");
    expect(d.dispatch).not.toHaveBeenCalled();
    expect(d.loadRow).not.toHaveBeenCalled();
  });

  it("fail-closed quando o has_role falha", async () => {
    const d = deps();
    await expect(
      runThresholdAlertTest(client(null, "boom"), "u1", input, d),
    ).rejects.toThrow("Forbidden");
    expect(d.dispatch).not.toHaveBeenCalled();
  });

  it("perfil/canal inexistente não dispara alerta", async () => {
    const d = deps(null);
    await expect(runThresholdAlertTest(client(true), "admin-1", input, d)).rejects.toThrow();
    expect(d.dispatch).not.toHaveBeenCalled();
  });
});

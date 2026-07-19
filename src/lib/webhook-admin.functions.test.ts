/**
 * Testes de validação do schema de configurações de alerta usado pelo
 * setAlertSettingsFn. Garantem mensagens em pt-BR consistentes com a UI
 * quando o usuário tenta salvar valores inválidos.
 */
import { describe, it, expect } from "vitest";
import { alertSettingsSchema } from "./webhook-admin.functions";

function firstError(input: unknown): string | undefined {
  const r = alertSettingsSchema.safeParse(input);
  return r.success ? undefined : r.error.issues[0]?.message;
}

describe("alertSettingsSchema", () => {
  it("aceita valores válidos", () => {
    const r = alertSettingsSchema.safeParse({
      providerFailureThreshold: 3,
      correlationFailureThreshold: 2,
      windowMs: 15 * 60_000,
    });
    expect(r.success).toBe(true);
  });

  it("rejeita threshold < 1 com mensagem em pt-BR", () => {
    expect(firstError({ providerFailureThreshold: 0 })).toBe(
      "O limite deve ser no mínimo 1.",
    );
  });

  it("rejeita threshold > 1000", () => {
    expect(firstError({ correlationFailureThreshold: 1001 })).toBe(
      "O limite deve ser no máximo 1000.",
    );
  });

  it("rejeita threshold não inteiro", () => {
    expect(firstError({ providerFailureThreshold: 2.5 })).toBe(
      "Use um número inteiro (sem casas decimais).",
    );
  });

  it("rejeita janela abaixo de 1 minuto", () => {
    expect(firstError({ windowMs: 30_000 })).toBe(
      "A janela deve ser no mínimo 1 minuto.",
    );
  });

  it("rejeita janela acima de 24 h", () => {
    expect(firstError({ windowMs: 25 * 60 * 60_000 })).toBe(
      "A janela deve ser no máximo 1440 minutos (24 h).",
    );
  });

  it("rejeita tipo não numérico", () => {
    expect(firstError({ windowMs: "muito" })).toBe("Informe um número inteiro.");
  });
});

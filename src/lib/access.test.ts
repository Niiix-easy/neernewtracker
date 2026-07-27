/** Acesso somente leitura de 15 minutos para convidados por afiliado. */
import { describe, it, expect } from "vitest";
import { computeAccess, isInviteAccess, INVITE_ACCESS_MS } from "@/lib/access";
import { INVITE_TTL_MS, REFERRED_ACCESS_MS } from "@/lib/referrals";

const now = Date.parse("2026-07-27T12:00:00.000Z");

describe("acesso por convite", () => {
  it("link de convite dura 24 horas e o acesso 15 minutos", () => {
    expect(INVITE_TTL_MS).toBe(24 * 60 * 60 * 1000);
    expect(REFERRED_ACCESS_MS).toBe(15 * 60 * 1000);
    expect(INVITE_ACCESS_MS).toBe(15 * 60 * 1000);
  });

  it("assinatura paga mantém acesso completo", () => {
    const access = computeAccess(
      { provider: "stripe", status: "active", current_period_end: null },
      now,
    );
    expect(access.mode).toBe("full");
    expect(access.readOnly).toBe(false);
  });

  it("convite ativo fica somente leitura", () => {
    const sub = {
      provider: "referral",
      status: "trialing",
      current_period_end: new Date(now + 5 * 60_000).toISOString(),
    };
    expect(isInviteAccess(sub)).toBe(true);
    const access = computeAccess(sub, now);
    expect(access.mode).toBe("read_only");
    expect(access.readOnly).toBe(true);
    expect(access.reason).toBe("acesso_convite_somente_leitura");
  });

  it("convite vencido fica expirado e bloqueado", () => {
    const access = computeAccess(
      {
        provider: "referral",
        status: "trialing",
        current_period_end: new Date(now - 1000).toISOString(),
      },
      now,
    );
    expect(access.mode).toBe("expired");
    expect(access.readOnly).toBe(true);
  });

  it("sem assinatura não é tratado como convite", () => {
    expect(computeAccess(null, now).mode).toBe("full");
  });
});

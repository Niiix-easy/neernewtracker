import { describe, expect, it } from "vitest";
import {
  computeReferralProgress,
  buildReferralCode,
  normalizeReferralCode,
  buildInviteUrl,
  normalizeInviteToken,
  countedSignups,
  describeSignupReason,
  REFERRAL_GOAL,
  CYCLE_MS,
} from "./referrals";

const DAY = 24 * 60 * 60 * 1000;
const base = Date.parse("2026-01-01T00:00:00.000Z");

const mk = (offsets: number[]) =>
  offsets.map((o, i) => ({
    id: `s${i}`,
    created_at: new Date(base + o).toISOString(),
    referred_user_id: `u${i}`,
  }));

describe("computeReferralProgress", () => {
  it("premia ao atingir 10 indicações dentro de 30 dias e zera o contador", () => {
    const p = computeReferralProgress(mk(Array.from({ length: 10 }, (_, i) => i * DAY)), base + 11 * DAY);
    expect(p.earnedRewards).toBe(1);
    expect(p.current).toBeNull();
    expect(p.currentCount).toBe(0);
  });

  it("não é cumulativo: excedente inicia um novo ciclo do zero", () => {
    const p = computeReferralProgress(mk(Array.from({ length: 12 }, (_, i) => i * DAY)), base + 13 * DAY);
    expect(p.earnedRewards).toBe(1);
    expect(p.currentCount).toBe(2);
    expect(p.remaining).toBe(REFERRAL_GOAL - 2);
  });

  it("zera quando a janela de 30 dias vence sem bater a meta", () => {
    const p = computeReferralProgress(mk([0, DAY, 2 * DAY]), base + CYCLE_MS + DAY);
    expect(p.earnedRewards).toBe(0);
    expect(p.current).toBeNull();
    expect(p.cycles.at(-1)?.status).toBe("expired");
  });

  it("mantém o ciclo aberto dentro da janela", () => {
    const p = computeReferralProgress(mk([0, DAY]), base + 5 * DAY);
    expect(p.current?.status).toBe("active");
    expect(p.currentCount).toBe(2);
  });

  it("indicação após o vencimento inicia um ciclo novo", () => {
    const p = computeReferralProgress(mk([0, CYCLE_MS + DAY]), base + CYCLE_MS + 2 * DAY);
    expect(p.cycles).toHaveLength(1);
    expect(p.cycles[0].status).toBe("expired");
    expect(p.currentCount).toBe(1);
  });
});

describe("códigos de convite", () => {
  it("gera código estável e normaliza entradas", () => {
    const code = buildReferralCode("3f2b1c4d-aaaa-bbbb-cccc-ddddeeeeffff");
    expect(code).toMatch(/^NER[A-Z0-9]{8}$/);
    expect(normalizeReferralCode(` ${code.toLowerCase()} `)).toBe(code);
    expect(normalizeReferralCode("abc")).toBeNull();
    expect(normalizeReferralCode("bad code!")).toBeNull();
  });

  it("monta o link de convite com aba de cadastro", () => {
    expect(buildInviteUrl("https://app.test/", "NER123")).toBe(
      "https://app.test/auth?tab=signup&ref=NER123",
    );
  });
});

describe("convite de 24 horas", () => {
  it("gera link com token e valida o formato do token", () => {
    const url = buildInviteUrl("https://app.test/", "NER1234", "invabc12345678");
    expect(url).toBe("https://app.test/auth?tab=signup&ref=NER1234&inv=invabc12345678");
    expect(normalizeInviteToken("invabc12345678")).toBe("invabc12345678");
    expect(normalizeInviteToken("curto")).toBeNull();
    expect(normalizeInviteToken(null)).toBeNull();
  });

  it("indicações não contadas ficam fora da cota do ciclo", () => {
    const base = Date.parse("2026-07-01T10:00:00Z");
    const rows = Array.from({ length: 3 }, (_, i) => ({
      id: `s${i}`,
      created_at: new Date(base + i * 1000).toISOString(),
      referred_user_id: `u${i}`,
      counted: i !== 1,
      reason: i === 1 ? "convite_expirado" : null,
    }));
    expect(countedSignups(rows)).toHaveLength(2);
    expect(computeReferralProgress(countedSignups(rows), base + 5000).currentCount).toBe(2);
  });

  it("descreve o motivo de não contabilização", () => {
    expect(describeSignupReason("convite_expirado")).toMatch(/24 horas/);
    expect(describeSignupReason(null)).toBe("—");
  });
});

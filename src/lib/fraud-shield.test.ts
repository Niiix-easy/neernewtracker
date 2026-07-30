import { describe, it, expect } from "vitest";
import { detectFraudSignals, summarizeFraud, evaluateFraud } from "./fraud-shield";
import { computeVisitorScore, scoreTier } from "./visitor-score";

const HUMAN_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36";

describe("Fraud Shield", () => {
  it("detecta bot por user agent", () => {
    const s = detectFraudSignals({ ua: "Mozilla/5.0 (compatible; Googlebot/2.1)" });
    expect(s.some((x) => x.signal_type === "bot_user_agent")).toBe(true);
  });

  it("detecta headless e automação", () => {
    const s = detectFraudSignals({
      ua: "Mozilla/5.0 HeadlessChrome/120",
      behavior: { webdriver: true, intervalsMs: [1000, 1000, 1000, 1000] },
    });
    const types = s.map((x) => x.signal_type);
    expect(types).toContain("headless_browser");
    expect(types).toContain("automation_flag");
    expect(types).toContain("uniform_intervals");
  });

  it("detecta datacenter e header de proxy", () => {
    const s = detectFraudSignals({
      ua: HUMAN_UA,
      asnOrg: "Amazon Technologies Inc.",
      headers: { via: "1.1 proxy" },
    });
    const types = s.map((x) => x.signal_type);
    expect(types).toContain("datacenter_asn");
    const state = summarizeFraud(s);
    expect(state.is_datacenter).toBe(true);
  });

  it("user agent ausente é sinalizado", () => {
    expect(detectFraudSignals({ ua: "" }).some((s) => s.signal_type === "missing_user_agent")).toBe(true);
  });

  it("tráfego humano legítimo mantém confiança alta", () => {
    const { state, signals } = evaluateFraud({
      ua: HUMAN_UA,
      behavior: { mouseMoves: 40, clicks: 3, scrollPct: 70, dwellMs: 45_000, pageCount: 3, intervalsMs: [1200, 4300, 900] },
    });
    expect(signals).toEqual([]);
    expect(state.is_bot).toBe(false);
    expect(state.trust_score).toBe(100);
    expect(state.risk_level).toBe("low");
  });

  it("consolida sinais em risco crítico", () => {
    const state = summarizeFraud([
      { signal_type: "bot_user_agent", severity: 5, detail: {} },
      { signal_type: "datacenter_asn", severity: 4, detail: {} },
    ]);
    expect(state.is_bot).toBe(true);
    expect(state.trust_score).toBeLessThan(55);
    expect(["high", "critical"]).toContain(state.risk_level);
    expect(state.reasons).toContain("bot_user_agent");
  });
});

describe("Visitor Score MVP", () => {
  const base = {
    totalTimeMs: 180_000,
    maxScrollPct: 90,
    sessionsCount: 4,
    eventsCount: 30,
    pagesCount: 8,
    source: "google",
    hoursSinceLastSeen: 2,
  };

  it("mantém o score dentro de 0–1000", () => {
    const low = computeVisitorScore({
      totalTimeMs: 0,
      maxScrollPct: 0,
      sessionsCount: 0,
      eventsCount: 0,
      source: "other",
      hoursSinceLastSeen: 24 * 90,
      trustScore: 0,
    });
    const high = computeVisitorScore({
      totalTimeMs: 900_000,
      maxScrollPct: 100,
      sessionsCount: 20,
      eventsCount: 200,
      pagesCount: 40,
      source: "email",
      hoursSinceLastSeen: 0,
      hasIntentEvent: true,
      hasCommerceEvent: true,
      hasIdentity: true,
      trustScore: 100,
    });
    expect(low.score).toBeGreaterThanOrEqual(0);
    expect(high.score).toBeLessThanOrEqual(1000);
    expect(high.score).toBeGreaterThan(low.score);
  });

  it("penaliza tráfego sem confiança", () => {
    const trusted = computeVisitorScore({ ...base, trustScore: 100 });
    const risky = computeVisitorScore({ ...base, trustScore: 5 });
    expect(risky.score).toBeLessThan(trusted.score);
    expect(risky.breakdown.fraudPenalty).toBeGreaterThan(trusted.breakdown.fraudPenalty);
  });

  it("eventos de intenção e compra elevam o score", () => {
    const plain = computeVisitorScore({ ...base, trustScore: 100 });
    const buyer = computeVisitorScore({ ...base, trustScore: 100, hasIntentEvent: true, hasCommerceEvent: true });
    expect(buyer.score).toBeGreaterThan(plain.score);
  });

  it("classifica níveis por faixa", () => {
    expect(scoreTier(0)).toBe("cold");
    expect(scoreTier(320)).toBe("warm");
    expect(scoreTier(600)).toBe("hot");
    expect(scoreTier(1000)).toBe("prime");
  });
});

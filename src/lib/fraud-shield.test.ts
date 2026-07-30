import { describe, it, expect } from "vitest";
import { detectFraudSignals, summarizeFraud, evaluateFraud } from "./fraud-shield";
import { computeVisitorScore, scoreTier } from "./visitor-score";

describe("Fraud Shield", () => {
  it("detecta bot por user agent", () => {
    const s = detectFraudSignals({ ua: "Mozilla/5.0 (compatible; Googlebot/2.1)" });
    expect(s.some((x) => x.type === "bot_ua")).toBe(true);
  });

  it("detecta headless e automação", () => {
    const s = detectFraudSignals({
      ua: "Mozilla/5.0 HeadlessChrome/120",
      webdriver: true,
      eventIntervalsMs: [1000, 1000, 1000, 1000],
    });
    const types = s.map((x) => x.type);
    expect(types).toContain("headless");
    expect(types).toContain("automation_flag");
    expect(types).toContain("uniform_intervals");
  });

  it("detecta datacenter/VPN por organização de ASN", () => {
    const s = detectFraudSignals({ ua: "Mozilla/5.0", asnOrg: "Amazon Technologies Inc." });
    expect(s.some((x) => x.type === "datacenter_ip")).toBe(true);
  });

  it("tráfego humano legítimo não gera sinais", () => {
    const { state } = evaluateFraud({
      ua: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36",
      eventIntervalsMs: [1200, 4300, 900, 15000],
      dwellMs: 45_000,
    });
    expect(state.is_bot).toBe(false);
    expect(state.trust_score).toBeGreaterThan(80);
    expect(state.risk_level).toBe("low");
  });

  it("resume sinais em confiança e nível de risco", () => {
    const state = summarizeFraud([
      { type: "bot_ua", weight: 60, detail: "bot" },
      { type: "datacenter_ip", weight: 30, detail: "aws" },
    ]);
    expect(state.is_bot).toBe(true);
    expect(state.is_datacenter).toBe(true);
    expect(state.trust_score).toBeLessThan(20);
    expect(["high", "critical"]).toContain(state.risk_level);
  });
});

describe("Visitor Score MVP", () => {
  it("mantém o score dentro de 0–1000", () => {
    const low = computeVisitorScore({
      dwellMs: 0,
      pageDepth: 0,
      sessions: 0,
      events: 0,
      maxScrollPct: 0,
      daysSinceLastSeen: 90,
      source: "direct",
      trustScore: 0,
    });
    expect(low.score).toBeGreaterThanOrEqual(0);
    const high = computeVisitorScore({
      dwellMs: 900_000,
      pageDepth: 40,
      sessions: 20,
      events: 200,
      maxScrollPct: 100,
      daysSinceLastSeen: 0,
      source: "meta",
      trustScore: 100,
    });
    expect(high.score).toBeLessThanOrEqual(1000);
    expect(high.score).toBeGreaterThan(low.score);
  });

  it("penaliza tráfego sem confiança", () => {
    const base = {
      dwellMs: 180_000,
      pageDepth: 8,
      sessions: 4,
      events: 30,
      maxScrollPct: 90,
      daysSinceLastSeen: 1,
      source: "google" as const,
    };
    const trusted = computeVisitorScore({ ...base, trustScore: 100 });
    const risky = computeVisitorScore({ ...base, trustScore: 5 });
    expect(risky.score).toBeLessThan(trusted.score);
  });

  it("classifica níveis por faixa", () => {
    expect(scoreTier(0)).toBe("cold");
    expect(scoreTier(1000)).toBe("prime");
    expect(["cold", "warm", "hot", "prime"]).toContain(scoreTier(500));
  });
});

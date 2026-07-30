/**
 * Módulo 3 (MVP) — Visitor Score 0–1000.
 *
 * Usa apenas os sinais disponíveis hoje: tempo de navegação, profundidade
 * (scroll/páginas), número de sessões, recência, origem do tráfego,
 * eventos de intenção/compra e o trust score do Fraud Shield.
 */

export type ScoreInput = {
  totalTimeMs: number;
  maxScrollPct: number;
  sessionsCount: number;
  eventsCount: number;
  pagesCount?: number;
  source: string;
  hoursSinceLastSeen?: number;
  hasIntentEvent?: boolean;
  hasCommerceEvent?: boolean;
  hasIdentity?: boolean;
  trustScore?: number; // 0..100 do Fraud Shield
};

export type ScoreBreakdown = {
  dwell: number;
  depth: number;
  frequency: number;
  recency: number;
  source: number;
  intent: number;
  identity: number;
  fraudPenalty: number;
};

export const SCORE_TIERS = ["cold", "warm", "hot", "prime"] as const;
export type ScoreTier = (typeof SCORE_TIERS)[number];

const SOURCE_QUALITY: Record<string, number> = {
  email: 120,
  organic: 110,
  meta: 90,
  google: 100,
  tiktok: 75,
  pinterest: 70,
  taboola: 45,
  referral: 70,
  direct: 85,
  other: 50,
};

const clamp = (v: number, max: number) => Math.max(0, Math.min(max, Math.round(v)));

export function scoreTier(score: number): ScoreTier {
  if (score >= 800) return "prime";
  if (score >= 550) return "hot";
  if (score >= 300) return "warm";
  return "cold";
}

/** Calcula o score 0–1000 e o detalhamento por dimensão. */
export function computeVisitorScore(input: ScoreInput): {
  score: number;
  tier: ScoreTier;
  breakdown: ScoreBreakdown;
} {
  const minutes = Math.max(0, input.totalTimeMs) / 60000;
  // Curva logarítmica: 1min ≈ 60, 5min ≈ 140, 20min ≈ 200 (teto).
  const dwell = clamp(Math.log1p(minutes) * 90, 200);

  const scroll = clamp((Math.max(0, Math.min(100, input.maxScrollPct)) / 100) * 110, 110);
  const pages = clamp(Math.log1p(Math.max(0, input.pagesCount ?? 0)) * 40, 70);
  const depth = clamp(scroll + pages, 180);

  const frequency = clamp(
    Math.log1p(Math.max(0, input.sessionsCount)) * 70 + Math.log1p(Math.max(0, input.eventsCount)) * 25,
    170,
  );

  const hours = input.hoursSinceLastSeen ?? 0;
  const recency = clamp(150 * Math.exp(-hours / 168), 150); // meia-vida ~1 semana

  const source = clamp(SOURCE_QUALITY[input.source] ?? SOURCE_QUALITY.other, 120);

  const intent = clamp((input.hasIntentEvent ? 70 : 0) + (input.hasCommerceEvent ? 110 : 0), 180);

  const identity = input.hasIdentity ? 100 : 0;

  const raw = dwell + depth + frequency + recency + source + intent + identity;

  // Fraude reduz proporcionalmente: trust 100 → sem perda; trust 0 → zera.
  const trust = Math.max(0, Math.min(100, input.trustScore ?? 100)) / 100;
  const fraudPenalty = Math.round(raw * (1 - trust));

  const score = Math.max(0, Math.min(1000, Math.round(raw - fraudPenalty)));

  return {
    score,
    tier: scoreTier(score),
    breakdown: { dwell, depth, frequency, recency, source, intent, identity, fraudPenalty },
  };
}

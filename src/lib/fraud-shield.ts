/**
 * Módulo 4 — Fraud Shield.
 *
 * Detecta bots, VPN/proxy, ranges de datacenter e navegação automatizada
 * a partir de user-agent, cabeçalhos, rede e sinais comportamentais.
 * Produz sinais individuais + estado de confiança consolidado por visitante.
 */

export const FRAUD_SIGNAL_TYPES = [
  "bot_user_agent",
  "headless_browser",
  "missing_user_agent",
  "automation_flag",
  "vpn_proxy_header",
  "datacenter_asn",
  "impossible_speed",
  "no_mouse_activity",
  "uniform_intervals",
  "zero_dwell_time",
  "click_flood",
] as const;
export type FraudSignalType = (typeof FRAUD_SIGNAL_TYPES)[number];

export type FraudSignal = {
  signal_type: FraudSignalType;
  severity: number; // 1..5
  detail: Record<string, unknown>;
};

export type FraudState = {
  is_bot: boolean;
  is_vpn: boolean;
  is_datacenter: boolean;
  is_automated: boolean;
  trust_score: number; // 0..100
  risk_level: "low" | "medium" | "high" | "critical";
  reasons: string[];
};

export type FraudInput = {
  ua?: string | null;
  headers?: Record<string, string | null | undefined>;
  asnOrg?: string | null;
  behavior?: {
    mouseMoves?: number;
    clicks?: number;
    scrollPct?: number;
    dwellMs?: number;
    pageCount?: number;
    intervalsMs?: number[];
    webdriver?: boolean;
    languages?: number;
  };
};

const BOT_UA_PATTERNS = [
  /bot\b/i,
  /crawler/i,
  /spider/i,
  /slurp/i,
  /curl\//i,
  /wget/i,
  /python-requests/i,
  /axios\//i,
  /node-fetch/i,
  /go-http-client/i,
  /java\//i,
  /okhttp/i,
  /scrapy/i,
  /ahrefs|semrush|mj12|dotbot|petalbot/i,
];

const HEADLESS_UA_PATTERNS = [/headlesschrome/i, /phantomjs/i, /electron\//i, /puppeteer/i, /playwright/i];

const VPN_HEADER_KEYS = ["via", "forwarded", "x-proxy-id", "proxy-connection", "x-vpn"];

const DATACENTER_ORGS = [
  "amazon",
  "aws",
  "google cloud",
  "gcp",
  "microsoft azure",
  "azure",
  "digitalocean",
  "linode",
  "hetzner",
  "ovh",
  "vultr",
  "oracle cloud",
  "contabo",
  "scaleway",
  "cloudflare",
  "m247",
  "choopa",
  "leaseweb",
];

const SEVERITY_WEIGHT: Record<FraudSignalType, number> = {
  bot_user_agent: 60,
  headless_browser: 55,
  missing_user_agent: 25,
  automation_flag: 50,
  vpn_proxy_header: 20,
  datacenter_asn: 40,
  impossible_speed: 30,
  no_mouse_activity: 15,
  uniform_intervals: 25,
  zero_dwell_time: 15,
  click_flood: 30,
};

function coefficientOfVariation(values: number[]): number {
  if (values.length < 3) return 1;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  if (mean <= 0) return 1;
  const variance = values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length;
  return Math.sqrt(variance) / mean;
}

/** Avalia todos os sinais de risco disponíveis para o evento/sessão. */
export function detectFraudSignals(input: FraudInput): FraudSignal[] {
  const signals: FraudSignal[] = [];
  const ua = input.ua ?? "";
  const headers = input.headers ?? {};
  const b = input.behavior ?? {};

  if (!ua.trim()) {
    signals.push({ signal_type: "missing_user_agent", severity: 2, detail: {} });
  } else {
    if (BOT_UA_PATTERNS.some((re) => re.test(ua))) {
      signals.push({ signal_type: "bot_user_agent", severity: 5, detail: { ua: ua.slice(0, 200) } });
    }
    if (HEADLESS_UA_PATTERNS.some((re) => re.test(ua))) {
      signals.push({ signal_type: "headless_browser", severity: 5, detail: { ua: ua.slice(0, 200) } });
    }
  }

  if (b.webdriver === true) {
    signals.push({ signal_type: "automation_flag", severity: 5, detail: { webdriver: true } });
  }

  const proxyHeader = VPN_HEADER_KEYS.find((k) => !!headers[k]);
  if (proxyHeader) {
    signals.push({
      signal_type: "vpn_proxy_header",
      severity: 2,
      detail: { header: proxyHeader },
    });
  }

  const asn = (input.asnOrg ?? "").toLowerCase();
  if (asn && DATACENTER_ORGS.some((org) => asn.includes(org))) {
    signals.push({ signal_type: "datacenter_asn", severity: 4, detail: { asn: input.asnOrg } });
  }

  if ((b.pageCount ?? 0) >= 5 && (b.dwellMs ?? 0) > 0 && b.dwellMs! / b.pageCount! < 400) {
    signals.push({
      signal_type: "impossible_speed",
      severity: 3,
      detail: { pages: b.pageCount, dwellMs: b.dwellMs },
    });
  }

  if ((b.clicks ?? 0) > 0 && (b.mouseMoves ?? 0) === 0) {
    signals.push({ signal_type: "no_mouse_activity", severity: 2, detail: { clicks: b.clicks } });
  }

  if (b.intervalsMs && b.intervalsMs.length >= 3 && coefficientOfVariation(b.intervalsMs) < 0.05) {
    signals.push({
      signal_type: "uniform_intervals",
      severity: 3,
      detail: { samples: b.intervalsMs.length },
    });
  }

  if ((b.dwellMs ?? -1) === 0 && (b.scrollPct ?? 0) === 0) {
    signals.push({ signal_type: "zero_dwell_time", severity: 2, detail: {} });
  }

  if ((b.clicks ?? 0) >= 20 && (b.dwellMs ?? 0) < 5000) {
    signals.push({ signal_type: "click_flood", severity: 3, detail: { clicks: b.clicks } });
  }

  return signals;
}

/** Consolida os sinais em um estado de confiança do visitante. */
export function summarizeFraud(signals: FraudSignal[]): FraudState {
  const penalty = signals.reduce((acc, s) => acc + SEVERITY_WEIGHT[s.signal_type], 0);
  const trust_score = Math.max(0, Math.min(100, 100 - penalty));
  const types = new Set(signals.map((s) => s.signal_type));

  const risk_level: FraudState["risk_level"] =
    trust_score >= 80 ? "low" : trust_score >= 55 ? "medium" : trust_score >= 25 ? "high" : "critical";

  return {
    is_bot: types.has("bot_user_agent") || types.has("headless_browser"),
    is_vpn: types.has("vpn_proxy_header"),
    is_datacenter: types.has("datacenter_asn"),
    is_automated:
      types.has("automation_flag") || types.has("uniform_intervals") || types.has("click_flood"),
    trust_score,
    risk_level,
    reasons: [...types],
  };
}

export function evaluateFraud(input: FraudInput): { signals: FraudSignal[]; state: FraudState } {
  const signals = detectFraudSignals(input);
  return { signals, state: summarizeFraud(signals) };
}

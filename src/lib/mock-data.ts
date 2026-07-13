/**
 * Dados mock para as telas do painel enquanto o Lovable Cloud não está ativo.
 * Ao trocar para o backend real, cada função vira uma server function
 * lendo `campaigns`, `orders`, `webhook_events`, etc.
 */

export type Campaign = {
  id: string;
  name: string;
  platform: "meta" | "google" | "tiktok" | "organic" | "outro";
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  spend: number;
  clicks: number;
  conversions: number;
  revenue: number;
};

export const mockCampaigns: Campaign[] = [
  { id: "c1", name: "Black Friday — Meta", platform: "meta", utmSource: "facebook", utmMedium: "cpc", utmCampaign: "bf2025", spend: 4520, clicks: 12840, conversions: 312, revenue: 41230 },
  { id: "c2", name: "Google Search — Marca", platform: "google", utmSource: "google", utmMedium: "cpc", utmCampaign: "brand", spend: 1840, clicks: 5210, conversions: 189, revenue: 26890 },
  { id: "c3", name: "TikTok — Awareness", platform: "tiktok", utmSource: "tiktok", utmMedium: "cpc", utmCampaign: "aware-q4", spend: 2210, clicks: 8930, conversions: 74, revenue: 9820 },
  { id: "c4", name: "Orgânico — Blog", platform: "organic", utmSource: "blog", utmMedium: "organic", utmCampaign: "seo", spend: 0, clicks: 3120, conversions: 58, revenue: 8110 },
];

export type WebhookEvent = {
  id: string;
  provider: "hotmart" | "kiwify" | "stripe" | "mercadopago";
  status: "ok" | "erro";
  summary: string;
  createdAt: string;
};

export const mockEvents: WebhookEvent[] = [
  { id: "e1", provider: "hotmart", status: "ok", summary: "Venda aprovada R$ 197,00", createdAt: "2026-07-12T14:20:00Z" },
  { id: "e2", provider: "stripe", status: "ok", summary: "checkout.session.completed R$ 89,00", createdAt: "2026-07-12T12:04:00Z" },
  { id: "e3", provider: "kiwify", status: "erro", summary: "Assinatura HMAC inválida", createdAt: "2026-07-12T09:41:00Z" },
  { id: "e4", provider: "mercadopago", status: "ok", summary: "payment.updated R$ 350,00", createdAt: "2026-07-11T22:10:00Z" },
];

export type Expense = { id: string; description: string; category: string; amount: number; date: string };
export const mockExpenses: Expense[] = [
  { id: "x1", description: "Assinatura Figma", category: "ferramenta", amount: 75, date: "2026-07-01" },
  { id: "x2", description: "Freela design de criativos", category: "equipe", amount: 1200, date: "2026-07-03" },
  { id: "x3", description: "Hospedagem", category: "operacional", amount: 180, date: "2026-07-05" },
];

export type Fee = { id: string; label: string; type: "imposto" | "taxa"; basis: "receita" | "gasto"; percent: number };
export const mockFees: Fee[] = [
  { id: "f1", label: "Imposto de Renda", type: "imposto", basis: "receita", percent: 6.5 },
  { id: "f2", label: "Taxa Stripe", type: "taxa", basis: "receita", percent: 3.99 },
];

export type Integration = { platform: string; status: "conectado" | "desconectado" | "erro"; account?: string };
export const mockIntegrations: Integration[] = [
  { platform: "Meta Ads", status: "conectado", account: "conta.principal@fb" },
  { platform: "Google Ads", status: "conectado", account: "MCC-234-812-9871" },
  { platform: "TikTok Ads", status: "desconectado" },
  { platform: "Kwai Ads", status: "desconectado" },
  { platform: "Taboola", status: "erro", account: "expirado" },
];

export const mockTokenUsage = Array.from({ length: 7 }).map((_, i) => ({
  day: `Dia ${i + 1}`,
  tokens: 5000 + Math.round(Math.random() * 12000),
}));

export type Provider = { id: string; name: string; active: boolean };
export const mockProviders: Provider[] = [
  { id: "openai", name: "OpenAI (GPT-4o / GPT-5)", active: true },
  { id: "anthropic", name: "Anthropic (Claude Sonnet)", active: false },
  { id: "google", name: "Google (Gemini 2.5)", active: false },
  { id: "mistral", name: "Mistral", active: false },
];

// ─────────────────────────────────────────────────────────────
// Séries diárias determinísticas — geradas a partir do "hoje".
// Determinístico pra evitar hydration mismatch em SSR.

type DailyPoint = {
  date: string; // ISO yyyy-mm-dd
  label: string; // dd/MM
  revenue: number;
  spend: number;
  orders: number;
  visitors: number;
};

// PRNG simples (mulberry32) — semente fixa por dia.
function seeded(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function toYmd(d: Date) {
  return d.toISOString().slice(0, 10);
}

/** Retorna N dias terminando em `end` (default: hoje). */
export function getDailyRange(days: number, end = new Date()): DailyPoint[] {
  const rnd = seeded(days * 7 + end.getFullYear() * 100 + end.getMonth());
  const out: DailyPoint[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(end);
    d.setDate(end.getDate() - i);
    const base = 1800 + Math.sin(i / 2) * 700;
    const rev = Math.round(base + rnd() * 1400);
    const spend = Math.round(600 + Math.cos(i / 3) * 260 + rnd() * 420);
    const orders = Math.round(6 + rnd() * 20);
    const visitors = Math.round(220 + rnd() * 480);
    out.push({
      date: toYmd(d),
      label: `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`,
      revenue: rev,
      spend,
      orders,
      visitors,
    });
  }
  return out;
}

export function sumRange(range: DailyPoint[]) {
  return range.reduce(
    (acc, p) => ({
      revenue: acc.revenue + p.revenue,
      spend: acc.spend + p.spend,
      orders: acc.orders + p.orders,
      visitors: acc.visitors + p.visitors,
    }),
    { revenue: 0, spend: 0, orders: 0, visitors: 0 },
  );
}

// ─────────────────────────────────────────────────────────────
// Vendas / pedidos (estilo Utmify)

export type OrderStatus = "aprovado" | "pendente" | "reembolsado" | "recusado";
export type Order = {
  id: string;
  product: string;
  customer: string;
  amount: number; // bruto
  net: number; // líquido após taxas
  status: OrderStatus;
  channel: string; // Meta / Google / TikTok / Orgânico / Direto
  utmSource: string;
  utmMedium: string;
  utmCampaign: string;
  provider: "hotmart" | "kiwify" | "stripe" | "mercadopago";
  createdAt: string;
};

const productPool = ["Curso Tráfego Pago", "Mentoria 1:1", "eBook Copywriting", "Assinatura Pro", "Bundle Anual"];
const customerPool = ["Ana Souza", "Bruno Lima", "Carla Dias", "Diego Alves", "Elisa Pinto", "Felipe Rocha", "Gisele Torres", "Hugo Marques"];
const channelPool: Array<{ ch: string; src: string; med: string; camp: string }> = [
  { ch: "Meta", src: "facebook", med: "cpc", camp: "bf2025" },
  { ch: "Google", src: "google", med: "cpc", camp: "brand" },
  { ch: "TikTok", src: "tiktok", med: "cpc", camp: "aware-q4" },
  { ch: "Orgânico", src: "blog", med: "organic", camp: "seo" },
  { ch: "Direto", src: "(direct)", med: "(none)", camp: "(none)" },
];
const providers: Order["provider"][] = ["hotmart", "kiwify", "stripe", "mercadopago"];
const statuses: OrderStatus[] = ["aprovado", "aprovado", "aprovado", "pendente", "reembolsado", "recusado"];

export function getOrders(days: number, end = new Date()): Order[] {
  const rnd = seeded(days * 13 + end.getDate());
  const count = Math.min(120, days * 6);
  const out: Order[] = [];
  for (let i = 0; i < count; i++) {
    const d = new Date(end);
    d.setDate(end.getDate() - Math.floor(rnd() * days));
    d.setHours(Math.floor(rnd() * 24), Math.floor(rnd() * 60));
    const ch = channelPool[Math.floor(rnd() * channelPool.length)];
    const amount = [47, 97, 197, 297, 497, 997][Math.floor(rnd() * 6)];
    const status = statuses[Math.floor(rnd() * statuses.length)];
    out.push({
      id: `ord-${i.toString(36)}-${Math.floor(rnd() * 1e6).toString(36)}`,
      product: productPool[Math.floor(rnd() * productPool.length)],
      customer: customerPool[Math.floor(rnd() * customerPool.length)],
      amount,
      net: Math.round(amount * 0.895 * 100) / 100,
      status,
      channel: ch.ch,
      utmSource: ch.src,
      utmMedium: ch.med,
      utmCampaign: ch.camp,
      provider: providers[Math.floor(rnd() * providers.length)],
      createdAt: d.toISOString(),
    });
  }
  return out.sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
}

export type ChannelMetrics = {
  channel: string;
  revenue: number;
  spend: number;
  orders: number;
  cpa: number;
  ticket: number;
  roas: number;
};

export function aggregateByChannel(orders: Order[]): ChannelMetrics[] {
  const map = new Map<string, ChannelMetrics>();
  for (const o of orders) {
    if (o.status !== "aprovado") continue;
    const cur = map.get(o.channel) ?? { channel: o.channel, revenue: 0, spend: 0, orders: 0, cpa: 0, ticket: 0, roas: 0 };
    cur.revenue += o.amount;
    cur.orders += 1;
    map.set(o.channel, cur);
  }
  // Gasto estimado por canal (mock — no real vem de `ad_spend`).
  const spendMap: Record<string, number> = { Meta: 4520, Google: 1840, TikTok: 2210, Orgânico: 0, Direto: 0 };
  for (const m of map.values()) {
    m.spend = spendMap[m.channel] ?? 0;
    m.cpa = m.orders > 0 ? Math.round((m.spend / m.orders) * 100) / 100 : 0;
    m.ticket = m.orders > 0 ? Math.round((m.revenue / m.orders) * 100) / 100 : 0;
    m.roas = m.spend > 0 ? Math.round((m.revenue / m.spend) * 100) / 100 : 0;
  }
  return [...map.values()].sort((a, b) => b.revenue - a.revenue);
}

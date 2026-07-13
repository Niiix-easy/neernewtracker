/**
 * Dados mock para as telas do painel enquanto o Lovable Cloud não está ativo.
 * Ao trocar para o backend real, cada função vira uma server function.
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

export const mockRevenueSeries = Array.from({ length: 14 }).map((_, i) => ({
  day: `${String(i + 1).padStart(2, "0")}/07`,
  receita: 2000 + Math.round(Math.sin(i / 2) * 800 + Math.random() * 1200),
  gasto: 800 + Math.round(Math.cos(i / 3) * 300 + Math.random() * 500),
}));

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
  { id: "xai", name: "xAI (Grok)", active: false },
  { id: "cohere", name: "Cohere", active: false },
  { id: "groq", name: "Groq", active: false },
  { id: "deepseek", name: "DeepSeek", active: false },
  { id: "perplexity", name: "Perplexity", active: false },
  { id: "azure_openai", name: "Azure OpenAI", active: false },
];

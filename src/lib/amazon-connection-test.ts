/**
 * MÓDULO INDEPENDENTE — Teste de conexão da Amazon (lógica pura).
 *
 * Descreve a bateria de verificações que valida o LWA (Login with Amazon)
 * e as permissões da SP-API antes de ativar a integração, e resume o
 * resultado para a UI. Sem banco, rede ou React.
 */

export type AmazonCheckId =
  | "credentials"
  | "lwa"
  | "orders_scope"
  | "inventory_scope"
  | "marketplace";

export type AmazonCheckStatus = "ok" | "warn" | "fail" | "skipped";

export type AmazonCheck = {
  id: AmazonCheckId;
  label: string;
  status: AmazonCheckStatus;
  detail: string;
  /** Duração da verificação, quando envolveu chamada externa. */
  durationMs?: number;
};

export type AmazonTestReport = {
  ok: boolean;
  account: string | null;
  checks: AmazonCheck[];
  startedAt: string;
  durationMs: number;
  /** Mensagem única para o toast. */
  summary: string;
};

export const AMAZON_CHECK_LABELS: Record<AmazonCheckId, string> = {
  credentials: "Campos obrigatórios",
  lwa: "Autenticação LWA (refresh token)",
  orders_scope: "Permissão de Pedidos (Orders v0)",
  inventory_scope: "Permissão de Estoque (FBA Inventory)",
  marketplace: "Marketplace e região",
};

export function checkStatusLabel(status: AmazonCheckStatus): string {
  switch (status) {
    case "ok":
      return "OK";
    case "warn":
      return "Atenção";
    case "fail":
      return "Falhou";
    default:
      return "Não testado";
  }
}

/** Traduz erros comuns da SP-API/LWA para instruções acionáveis em pt-BR. */
export function explainAmazonError(raw: string | null | undefined): string {
  const t = (raw ?? "").toLowerCase();
  if (!t) return "Erro não identificado.";
  if (t.includes("invalid_grant"))
    return "Refresh token inválido ou revogado. Reautorize o app no Seller Central e gere um novo token.";
  if (t.includes("invalid_client"))
    return "Client ID/Secret do LWA não conferem com o app cadastrado no Seller Central.";
  if (t.includes("unauthorized") || t.includes("403") || t.includes("access to requested resource is denied"))
    return "O app não tem a permissão (role) necessária na SP-API. Habilite os escopos no Developer Central e reautorize.";
  if (t.includes("429") || t.includes("quotaexceeded"))
    return "Limite de chamadas da SP-API atingido. Aguarde alguns minutos e teste novamente.";
  if (t.includes("invalid input") || t.includes("400"))
    return "Parâmetros recusados pela SP-API. Confira o Marketplace ID e a região informados.";
  if (t.includes("404")) return "Endpoint indisponível para esta região. Confira a região (na/eu/fe).";
  return raw ?? "Erro não identificado.";
}

/** Uma falha em qualquer etapa crítica reprova o teste. */
export function isAmazonTestOk(checks: AmazonCheck[]): boolean {
  const critical: AmazonCheckId[] = ["credentials", "lwa"];
  return !checks.some((c) => critical.includes(c.id) && c.status === "fail");
}

export function summarizeAmazonTest(checks: AmazonCheck[]): string {
  const fails = checks.filter((c) => c.status === "fail").length;
  const warns = checks.filter((c) => c.status === "warn").length;
  if (fails > 0) return `${fails} verificação(ões) falharam — a integração não deve ser ativada ainda.`;
  if (warns > 0) return `Conexão válida com ${warns} ponto(s) de atenção nas permissões.`;
  return "Conexão válida: LWA autenticado e permissões da SP-API confirmadas.";
}

export function buildAmazonReport(
  checks: AmazonCheck[],
  meta: { account: string | null; startedAt: string; durationMs: number },
): AmazonTestReport {
  return {
    ok: isAmazonTestOk(checks),
    account: meta.account,
    checks,
    startedAt: meta.startedAt,
    durationMs: meta.durationMs,
    summary: summarizeAmazonTest(checks),
  };
}

/** Nunca exibimos segredos: apenas o formato/presença de cada campo. */
export function maskedCredentialHints(credentials: Record<string, string>): Array<{ field: string; hint: string }> {
  const fields = ["seller_id", "marketplace_id", "refresh_token", "client_id", "client_secret", "region"];
  return fields.map((field) => {
    const v = (credentials[field] ?? "").trim();
    if (!v) return { field, hint: "ausente" };
    if (field === "refresh_token" || field === "client_secret") return { field, hint: `${v.length} caracteres` };
    return { field, hint: v.length > 12 ? `${v.slice(0, 6)}…${v.slice(-3)}` : v };
  });
}

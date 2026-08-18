/**
 * Regras do módulo Afiliado (puras, testáveis sem backend).
 *
 * Regra de negócio:
 * - Cada indicação válida = 1 novo usuário cadastrado pelo link do afiliado.
 * - A meta é de 10 indicações dentro de uma janela de 30 dias.
 * - Ao bater a meta, o afiliado ganha 1 assinatura (30 dias) e o contador
 *   ZERA imediatamente (não é cumulativo — o excedente não passa para o
 *   próximo ciclo).
 * - Se a janela de 30 dias terminar sem atingir 10 indicações, o contador
 *   zera e um novo ciclo começa na próxima indicação.
 */

export const REFERRAL_GOAL = 10;
export const REFERRAL_CYCLE_DAYS = 30;
export const CYCLE_MS = REFERRAL_CYCLE_DAYS * 24 * 60 * 60 * 1000;

export type ReferralSignup = { id: string; created_at: string; referred_user_id: string };

export type ReferralCycleResult = {
  startedAt: number;
  endsAt: number;
  count: number;
  status: "rewarded" | "expired" | "active";
  rewardedAt?: number;
  signupIds: string[];
};

export type ReferralProgress = {
  /** Ciclos fechados (premiados ou expirados), em ordem cronológica. */
  cycles: ReferralCycleResult[];
  /** Ciclo em andamento (pode não existir se não houver indicação recente). */
  current: ReferralCycleResult | null;
  /** Total de recompensas que o histórico de indicações justifica. */
  earnedRewards: number;
  /** Indicações válidas no ciclo atual. */
  currentCount: number;
  /** Quantas faltam para a próxima assinatura. */
  remaining: number;
  totalSignups: number;
};

/**
 * Reconstrói ciclos a partir do histórico de indicações.
 * Cada ciclo começa na primeira indicação após o fechamento do anterior.
 */
export function computeReferralProgress(
  signups: ReferralSignup[],
  now = Date.now(),
  goal = REFERRAL_GOAL,
): ReferralProgress {
  const sorted = [...signups]
    .map((s) => ({ ...s, ts: new Date(s.created_at).getTime() }))
    .filter((s) => Number.isFinite(s.ts))
    .sort((a, b) => a.ts - b.ts);

  const cycles: ReferralCycleResult[] = [];
  let open: ReferralCycleResult | null = null;

  for (const s of sorted) {
    if (open && s.ts > open.endsAt) {
      // Janela venceu sem bater a meta: ciclo expira e o contador zera.
      cycles.push({ ...open, status: "expired" });
      open = null;
    }
    if (!open) {
      open = { startedAt: s.ts, endsAt: s.ts + CYCLE_MS, count: 0, status: "active", signupIds: [] };
    }
    open.count += 1;
    open.signupIds.push(s.id);
    if (open.count >= goal) {
      cycles.push({ ...open, status: "rewarded", rewardedAt: s.ts });
      open = null; // não cumulativo: zera na hora
    }
  }

  if (open && now > open.endsAt) {
    cycles.push({ ...open, status: "expired" });
    open = null;
  }

  const earnedRewards = cycles.filter((c) => c.status === "rewarded").length;
  const currentCount = open?.count ?? 0;

  return {
    cycles,
    current: open,
    earnedRewards,
    currentCount,
    remaining: Math.max(0, goal - currentCount),
    totalSignups: sorted.length,
  };
}

/** Código de convite curto e legível derivado do id do usuário. */
export function buildReferralCode(userId: string): string {
  return `NER${userId.replace(/-/g, "").slice(0, 8).toUpperCase()}`;
}

export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = String(raw).trim().toUpperCase();
  return /^[A-Z0-9]{4,24}$/.test(code) ? code : null;
}

/** Validade do link de convite e do acesso concedido ao indicado. */
export const INVITE_TTL_MS = 24 * 60 * 60 * 1000; // 24 horas (link de afiliado)
export const REFERRED_ACCESS_MS = 0; // Removido trial de 15 minutos (acesso pago necessário)

export function buildInviteUrl(origin: string, code: string, token?: string): string {
  const base = `${origin.replace(/\/$/, "")}/auth?tab=signup&ref=${encodeURIComponent(code)}`;
  return token ? `${base}&inv=${encodeURIComponent(token)}` : base;
}

export function normalizeInviteToken(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = String(raw).trim();
  return /^[A-Za-z0-9_-]{8,64}$/.test(t) ? t : null;
}

export type ReferralSignupRow = ReferralSignup & {
  counted?: boolean | null;
  reason?: string | null;
  validated_at?: string | null;
  invite_token?: string | null;
};

export const SIGNUP_REASON_LABELS: Record<string, string> = {
  convite_expirado: "Convite expirado (link vale 24 horas)",
  convite_ja_utilizado: "Link de convite já utilizado",
  convite_inexistente: "Convite inexistente",
  auto_indicacao: "Auto-indicação não conta",
  ja_vinculado: "Usuário já vinculado a outro afiliado",
  codigo_invalido: "Código de convite inválido",
};

export function describeSignupReason(reason?: string | null): string {
  if (!reason) return "—";
  return SIGNUP_REASON_LABELS[reason] ?? reason;
}

/** Apenas indicações contadas entram na cota do ciclo. */
export function countedSignups(rows: ReferralSignupRow[]): ReferralSignup[] {
  return rows.filter((r) => r.counted !== false);
}

/** Regras que podem bloquear a contabilização de uma indicação. */
export type BlockRule = "cota" | "ttl_expirado" | "token_ja_usado" | "outra" | "nenhuma";

export type SignupBlockDetail = {
  rule: BlockRule;
  ruleLabel: string;
  explanation: string;
  correlationId: string;
};

const RULE_LABEL: Record<BlockRule, string> = {
  cota: "Cota do ciclo",
  ttl_expirado: "TTL expirado",
  token_ja_usado: "Token já utilizado",
  outra: "Outra regra",
  nenhuma: "Sem bloqueio",
};

/** Correlation id determinístico por indicação (usado no drill-down/auditoria). */
export function buildSignupCorrelationId(signup: { id: string; code?: string | null }): string {
  const id = String(signup.id ?? "").replace(/-/g, "").slice(0, 12);
  const code = (signup.code ?? "NA").toString().toUpperCase();
  return `sign-${code}-${id || "000000000000"}`;
}

/**
 * Explica exatamente qual regra bloqueou a indicação, a partir do motivo
 * gravado no backend e do estado do ciclo (cota atingida).
 */
export function describeSignupBlock(
  signup: ReferralSignupRow,
  opts: { quotaReached?: boolean } = {},
): SignupBlockDetail {
  const correlationId = buildSignupCorrelationId(signup);
  if (signup.counted !== false) {
    return {
      rule: "nenhuma",
      ruleLabel: RULE_LABEL.nenhuma,
      explanation: "Indicação válida e contabilizada na cota do ciclo.",
      correlationId,
    };
  }

  let rule: BlockRule = "outra";
  if (signup.reason === "convite_expirado") rule = "ttl_expirado";
  else if (signup.reason === "convite_ja_utilizado") rule = "token_ja_usado";
  else if (opts.quotaReached) rule = "cota";

  const explanation =
    rule === "ttl_expirado"
      ? `Convite usado após o TTL de ${INVITE_TTL_MS / 3_600_000}h do link de afiliado.`
      : rule === "token_ja_usado"
        ? "O token do convite é de uso único e já havia sido consumido."
        : rule === "cota"
          ? `Cota de ${REFERRAL_GOAL} indicações do ciclo de ${REFERRAL_CYCLE_DAYS} dias já atingida — excedentes não são cumulativos.`
          : describeSignupReason(signup.reason);

  return { rule, ruleLabel: RULE_LABEL[rule], explanation, correlationId };
}


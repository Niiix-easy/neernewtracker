/**
 * Modo de acesso do usuário.
 *
 * Usuário que entrou por link de convite de afiliado tem acesso SOMENTE
 * LEITURA por 15 minutos: pode visualizar as telas, mas nenhuma função de
 * escrita/integração é permitida (nem no cliente, nem no servidor).
 */

export const INVITE_ACCESS_MS = 15 * 60 * 1000; // 15 minutos

export type AccessMode = "full" | "read_only" | "expired";

export type SubscriptionLike = {
  provider?: string | null;
  status?: string | null;
  current_period_end?: string | null;
  metadata?: Record<string, unknown> | null;
} | null;

export type AccessInfo = {
  mode: AccessMode;
  readOnly: boolean;
  /** Fim do acesso de convite, quando aplicável. */
  accessEndsAt: string | null;
  reason: string | null;
};

/** Um acesso é "de convite" quando veio do fluxo de afiliado. */
export function isInviteAccess(sub: SubscriptionLike): boolean {
  if (!sub) return false;
  const source = (sub.metadata as Record<string, unknown> | null)?.source;
  return sub.provider === "referral" && (sub.status === "trialing" || source === "referral_invite");
}

export function computeAccess(sub: SubscriptionLike, now = Date.now()): AccessInfo {
  if (!isInviteAccess(sub)) {
    return { mode: "full", readOnly: false, accessEndsAt: null, reason: null };
  }
  const endsAt = sub?.current_period_end ?? null;
  const ts = endsAt ? new Date(endsAt).getTime() : 0;
  if (!ts || ts <= now) {
    return {
      mode: "expired",
      readOnly: true,
      accessEndsAt: endsAt,
      reason: "acesso_convite_expirado",
    };
  }
  return {
    mode: "read_only",
    readOnly: true,
    accessEndsAt: endsAt,
    reason: "acesso_convite_somente_leitura",
  };
}

export const READ_ONLY_MESSAGE =
  "Seu acesso veio de um convite de afiliado: visualização por 15 minutos, sem integrações ou alterações.";

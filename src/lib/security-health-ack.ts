/**
 * MÓDULO INDEPENDENTE — Reconhecimento (ack) de alertas operacionais do
 * endpoint de health 503 por janela de tempo. Puro: sem I/O.
 *
 * Enquanto houver um ack válido, o dispatcher não envia novas notificações
 * de `health_down`. O ack é automaticamente invalidado quando a condição
 * melhora (assinatura dos módulos com problema muda) ou quando expira.
 */
export type HealthAck = {
  /** ISO em que o ack foi registrado. */
  ackedAt: string;
  /** ISO até quando o silêncio vale. */
  until: string;
  /** Quem reconheceu. */
  actorId?: string | null;
  actorEmail?: string | null;
  note?: string | null;
  /** Assinatura dos módulos fora do ar no momento do ack. */
  signature: string;
};

export const ACK_WINDOW_LIMITS = { minMinutes: 5, maxMinutes: 24 * 60 } as const;
export const DEFAULT_ACK_MINUTES = 60;

export function clampAckMinutes(minutes: unknown): number {
  const n = Number(minutes);
  if (!Number.isFinite(n)) return DEFAULT_ACK_MINUTES;
  return Math.min(Math.max(Math.floor(n), ACK_WINDOW_LIMITS.minMinutes), ACK_WINDOW_LIMITS.maxMinutes);
}

type ModuleLike = { name?: string | null; status?: string | null };

/** Assinatura estável dos módulos que não estão "ok". */
export function healthSignature(modules: ModuleLike[] | null | undefined): string {
  const bad = (modules ?? [])
    .filter((m) => (m?.status ?? "ok") !== "ok")
    .map((m) => `${m?.name ?? "?"}:${m?.status ?? "?"}`)
    .sort();
  return bad.length === 0 ? "ok" : bad.join(",");
}

export function buildAck(input: {
  minutes?: number;
  now?: Date;
  actorId?: string | null;
  actorEmail?: string | null;
  note?: string | null;
  signature: string;
}): HealthAck {
  const now = input.now ?? new Date();
  const minutes = clampAckMinutes(input.minutes);
  return {
    ackedAt: now.toISOString(),
    until: new Date(now.getTime() + minutes * 60_000).toISOString(),
    actorId: input.actorId ?? null,
    actorEmail: input.actorEmail ?? null,
    note: (input.note ?? "").trim() || null,
    signature: input.signature,
  };
}

export type AckDecision = { silenced: boolean; reason: string };

/**
 * Decide se o alerta deve ser silenciado. O ack só vale para a mesma
 * condição (mesma assinatura) e dentro da janela.
 */
export function shouldSilence(
  ack: HealthAck | null | undefined,
  currentSignature: string,
  now: Date = new Date(),
): AckDecision {
  if (!ack) return { silenced: false, reason: "sem ack registrado" };
  const until = Date.parse(ack.until);
  if (!Number.isFinite(until) || until <= now.getTime()) {
    return { silenced: false, reason: "ack expirado" };
  }
  if (ack.signature !== currentSignature) {
    return { silenced: false, reason: "condição mudou desde o ack" };
  }
  return { silenced: true, reason: `silenciado até ${new Date(until).toISOString()}` };
}

export function describeAck(ack: HealthAck | null | undefined, now: Date = new Date()): string {
  if (!ack) return "Nenhum ack ativo — alertas de health 503 serão enviados.";
  const until = Date.parse(ack.until);
  if (!Number.isFinite(until) || until <= now.getTime()) return "Ack expirado — alertas voltaram a ser enviados.";
  const mins = Math.max(1, Math.round((until - now.getTime()) / 60_000));
  return `Ack ativo por mais ~${mins} min (condição: ${ack.signature}).`;
}

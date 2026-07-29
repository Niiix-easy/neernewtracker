/**
 * Limites do export JSON da trilha (lógica pura, testável).
 *
 * Observação: o backend não possui um primitivo padrão de rate limiting.
 * Este limite é ad-hoc, contabilizado na tabela de auditoria
 * `public.trail_export_downloads` (janela deslizante por usuário).
 */
export const TRAIL_EXPORT_LIMITS = {
  /** Janela do rate limit, em segundos. */
  windowSeconds: 300,
  /** Downloads permitidos por usuário dentro da janela. */
  maxDownloads: 10,
  /** Máximo de tentativas retornadas (fila + arquivo). */
  maxAttempts: 5_000,
  /** Máximo de itens da fila retornados. */
  maxQueueItems: 500,
  /** Tamanho máximo do payload serializado, em bytes (~5 MB). */
  maxBytes: 5 * 1024 * 1024,
} as const;

export type RateDecision =
  | { allowed: true; remaining: number }
  | { allowed: false; retryAfterSeconds: number; attempts: number };

/**
 * Decide se um novo download é permitido a partir dos timestamps dos
 * downloads recentes do mesmo usuário (mais recentes primeiro ou não).
 */
export function decideTrailExportRate(
  recentTimestamps: string[],
  now: Date = new Date(),
  limits = TRAIL_EXPORT_LIMITS,
): RateDecision {
  const windowMs = limits.windowSeconds * 1000;
  const cutoff = now.getTime() - windowMs;
  const inWindow = recentTimestamps
    .map((t) => new Date(t).getTime())
    .filter((t) => Number.isFinite(t) && t > cutoff)
    .sort((a, b) => a - b);

  if (inWindow.length < limits.maxDownloads) {
    return { allowed: true, remaining: limits.maxDownloads - inWindow.length };
  }
  const oldest = inWindow[0];
  const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now.getTime()) / 1000));
  return { allowed: false, retryAfterSeconds, attempts: inWindow.length };
}

export type TruncationResult<T> = {
  rows: T[];
  truncated: boolean;
  dropped: number;
};

/** Aplica o teto de linhas, sinalizando truncamento. */
export function capRows<T>(rows: T[], max: number): TruncationResult<T> {
  if (rows.length <= max) return { rows, truncated: false, dropped: 0 };
  return { rows: rows.slice(0, max), truncated: true, dropped: rows.length - max };
}

/**
 * Garante o teto de bytes do payload: enquanto exceder, corta as tentativas
 * pela metade (mantendo as mais recentes) e marca truncamento.
 */
export function enforceByteLimit(
  payload: { attempts: unknown[]; archivedAttempts: unknown[]; truncated: boolean },
  maxBytes = TRAIL_EXPORT_LIMITS.maxBytes,
): { body: string; bytes: number; truncated: boolean } {
  let body = JSON.stringify(payload, null, 2);
  let bytes = new TextEncoder().encode(body).length;
  let guard = 0;

  while (bytes > maxBytes && guard < 20) {
    const total = payload.attempts.length + payload.archivedAttempts.length;
    if (total <= 1) break;
    payload.attempts = payload.attempts.slice(-Math.max(1, Math.floor(payload.attempts.length / 2)));
    payload.archivedAttempts = payload.archivedAttempts.slice(
      -Math.max(0, Math.floor(payload.archivedAttempts.length / 2)),
    );
    payload.truncated = true;
    body = JSON.stringify(payload, null, 2);
    bytes = new TextEncoder().encode(body).length;
    guard += 1;
  }

  return { body, bytes, truncated: payload.truncated };
}

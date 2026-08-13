/**
 * Autenticação dos endpoints internos de cron (`/api/public/hooks/*`).
 *
 * IMPORTANTE (segurança): estes hooks NÃO podem ser autenticados com a
 * chave anon/publishable do Supabase — ela é pública e vai no bundle do
 * navegador, o que permitiria qualquer visitante disparar jobs internos.
 *
 * Usamos um segredo server-only compartilhado:
 *   - `CRON_SHARED_SECRET` (preferencial) ou
 *   - `MONITOR_SHARED_SECRET` (fallback, já usado por plans-sync/security-rescan)
 *
 * Enviado em um destes headers: `x-cron-secret` ou `x-monitor-secret`.
 * Fail-closed: sem segredo configurado no servidor, responde 401.
 */
import { timingSafeEqual } from "node:crypto";

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length || ab.length === 0) return false;
  return timingSafeEqual(ab, bb);
}

/** Retorna `null` quando autorizado, ou a `Response` 401 a devolver. */
export function requireCronAuth(request: Request): Response | null {
  const expected =
    process.env.CRON_SHARED_SECRET ?? process.env.MONITOR_SHARED_SECRET;
  const provided =
    request.headers.get("x-cron-secret") ??
    request.headers.get("x-monitor-secret");

  if (expected && provided && safeEq(provided, expected)) return null;

  return new Response(
    JSON.stringify({
      ok: false,
      error:
        "unauthorized: header x-cron-secret (CRON_SHARED_SECRET) ausente ou inválido",
    }),
    { status: 401, headers: { "content-type": "application/json" } },
  );
}

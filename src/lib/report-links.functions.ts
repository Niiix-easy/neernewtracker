/**
 * Links de download do relatório de auditoria — validação no backend.
 *
 * Regras:
 * - o token é emitido para um `correlation_id` específico e um usuário;
 * - é de USO ÚNICO: ao consumir, o registro é marcado como usado e um token
 *   sucessor (rotativo) é emitido automaticamente para o mesmo correlation id;
 * - após `expires_at` o token não pode mais ser usado, mesmo que não consumido.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const TTL_DEFAULT = 300;

function newToken(): string {
  const rnd = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `rl_${Date.now().toString(36)}_${rnd.replace(/-/g, "").slice(0, 16)}`;
}

export const issueReportLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        correlationId: z.string().min(1).max(200),
        attemptIndex: z.number().int().min(1).max(9999).optional(),
        ttlSeconds: z.number().int().min(10).max(3600).default(TTL_DEFAULT),
        rotatedFrom: z.string().max(200).optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const token = newToken();
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + data.ttlSeconds * 1000);
    const { error } = await context.supabase.rpc as never; // placeholder removido abaixo
    void error;
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error: insErr } = await supabaseAdmin.from("report_download_links").insert({
      token,
      user_id: context.userId,
      correlation_id: data.correlationId,
      attempt_index: data.attemptIndex ?? null,
      issued_at: issuedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
      rotated_from: data.rotatedFrom ?? null,
      max_uses: 1,
      uses: 0,
    });
    if (insErr) throw new Error(insErr.message);
    return {
      token,
      correlationId: data.correlationId,
      attemptIndex: data.attemptIndex,
      issuedAt: issuedAt.getTime(),
      expiresAt: expiresAt.getTime(),
    };
  });

export const consumeReportLink = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        token: z.string().min(1).max(200),
        correlationId: z.string().min(1).max(200),
        ttlSeconds: z.number().int().min(10).max(3600).default(TTL_DEFAULT),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: row, error } = await supabaseAdmin
      .from("report_download_links")
      .select("*")
      .eq("token", data.token)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row || row.user_id !== context.userId) {
      return { ok: false as const, reason: "nao_encontrado" as const };
    }
    if (row.correlation_id !== data.correlationId) {
      return { ok: false as const, reason: "correlacao_invalida" as const };
    }
    if (Date.now() > new Date(row.expires_at).getTime()) {
      return { ok: false as const, reason: "expirado" as const };
    }
    if (row.uses >= row.max_uses || row.used_at) {
      return { ok: false as const, reason: "ja_utilizado" as const };
    }

    await supabaseAdmin
      .from("report_download_links")
      .update({ uses: row.uses + 1, used_at: new Date().toISOString() })
      .eq("token", row.token);

    // Token rotativo: emite o sucessor para o mesmo correlation id.
    const next = newToken();
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + data.ttlSeconds * 1000);
    await supabaseAdmin.from("report_download_links").insert({
      token: next,
      user_id: context.userId,
      correlation_id: row.correlation_id,
      attempt_index: row.attempt_index,
      issued_at: issuedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
      rotated_from: row.token,
      max_uses: 1,
      uses: 0,
    });

    return {
      ok: true as const,
      next: {
        token: next,
        correlationId: row.correlation_id,
        attemptIndex: row.attempt_index ?? undefined,
        issuedAt: issuedAt.getTime(),
        expiresAt: expiresAt.getTime(),
      },
    };
  });

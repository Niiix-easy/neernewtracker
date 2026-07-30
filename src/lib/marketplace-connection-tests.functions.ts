/**
 * MÓDULO INDEPENDENTE — Consulta do histórico de testes de conexão.
 *
 * Somente leitura de `marketplace_connection_tests` (RLS: dono ou admin).
 * Nunca retorna credenciais — a tabela não as armazena.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import type { ConnectionTestRow } from "@/lib/marketplace-connection-tests";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,connection_id,platform,account_label,ok,summary,checks,duration_ms,started_at,finished_at,created_at";

export const listConnectionTests = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        connectionId: z.string().uuid().optional(),
        account: z.string().max(200).optional(),
        from: z.string().max(40).optional(),
        to: z.string().max(40).optional(),
        result: z.enum(["any", "ok", "failed"]).default("any"),
        limit: z.number().int().min(1).max(2000).default(25),
        offset: z.number().int().min(0).max(200_000).default(0),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: ConnectionTestRow[]; error: string | null }> => {
    let q = (context.supabase as any)
      .from("marketplace_connection_tests")
      .select(COLUMNS)
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    if (data.account) q = q.ilike("account_label", `%${data.account}%`);
    if (data.from) q = q.gte("created_at", new Date(data.from).toISOString());
    if (data.to) q = q.lte("created_at", new Date(new Date(data.to).getTime() + 86_399_999).toISOString());
    if (data.result === "ok") q = q.eq("ok", true);
    if (data.result === "failed") q = q.eq("ok", false);
    const { data: rows, error } = await q;

    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as ConnectionTestRow[], error: null };
  });

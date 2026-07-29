import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { isAdmin } from "@/lib/admin-check";
import {
  buildExportKey,
  checkExportRequest,
  resolveExportCapability,
  type ExportCapability,
  type ExportPrivilegeRow,
} from "@/lib/export-access";
import {
  SIGNED_EXPORT_TTL_SECONDS,
  signExportToken,
  type SignedExportPayload,
} from "@/lib/export-signing";

const Schema = z.object({
  correlationIds: z.array(z.string().min(1).max(200)).min(1).max(50),
  offset: z.number().int().min(0).max(1_000_000).default(0),
  limit: z.number().int().min(1).max(50_000).default(5_000),
  format: z.enum(["csv", "json"]).default("csv"),
  includeArchive: z.boolean().default(false),
  from: z.string().max(40).nullable().default(null),
  to: z.string().max(40).nullable().default(null),
  sources: z.array(z.string().max(40)).max(10).default([]),
  errorTypes: z.array(z.string().max(40)).max(10).default([]),
  search: z.string().max(200).nullable().default(null),
  ttlSeconds: z.number().int().min(60).max(3600).default(SIGNED_EXPORT_TTL_SECONDS),
  /** Continua o download a partir do checkpoint salvo. */
  resume: z.boolean().default(false),
});

type AuthedContext = {
  supabase: { rpc: (fn: never, args: never) => never; from: (t: string) => any };
  userId: string;
  claims?: { email?: string };
};

async function loadCapability(context: unknown): Promise<ExportCapability> {
  const ctx = context as AuthedContext & { supabase: any };
  const admin = await isAdmin(ctx.supabase, ctx.userId);
  if (admin) return resolveExportCapability(true, null);
  const { data } = await ctx.supabase
    .from("export_privileges")
    .select("can_export, can_batch, max_rows")
    .eq("user_id", ctx.userId)
    .maybeSingle();
  return resolveExportCapability(false, (data as ExportPrivilegeRow) ?? null);
}

/** Capacidade do usuário atual — a UI usa para esconder/limitar o lote. */
export const getMyExportCapability = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => loadCapability(context));

/**
 * Gera uma URL assinada (HMAC, expira em minutos) para baixar a trilha de
 * um ou vários correlation_ids em um único arquivo consolidado, servido por
 * streaming — o servidor nunca materializa o payload inteiro em memória.
 *
 * Acesso: admin ou usuário com `export_privileges.can_export`; lote exige
 * `can_batch`. O teto de linhas do perfil é aplicado ao `limit`.
 */
export const createSignedTrailExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Schema.parse(d))
  .handler(async ({ data, context }) => {
    const cap = await loadCapability(context);
    const cids = [...new Set(data.correlationIds)];
    const check = checkExportRequest(cap, { correlationCount: cids.length, limit: data.limit });
    if (!check.ok) throw new Error(check.message);

    const secret = process.env.EXPORT_SIGNING_SECRET;
    if (!secret) throw new Error("EXPORT_SIGNING_SECRET não configurado");

    const scope = {
      correlationIds: cids,
      format: data.format,
      includeArchive: data.includeArchive,
      from: data.from,
      to: data.to,
      sources: data.sources,
      errorTypes: data.errorTypes,
      search: data.search,
    };

    const now = Date.now();
    const payload: SignedExportPayload = {
      cids,
      offset: data.offset,
      limit: check.limit,
      format: data.format,
      includeArchive: data.includeArchive,
      from: data.from,
      to: data.to,
      sources: data.sources,
      errorTypes: data.errorTypes,
      search: data.search,
      uid: (context as AuthedContext).userId,
      email: (context as AuthedContext).claims?.email ?? null,
      iat: now,
      exp: now + data.ttlSeconds * 1000,
      jti: crypto.randomUUID(),
      key: buildExportKey(scope),
      resume: data.resume,
    };

    const token = await signExportToken(payload, secret);
    return {
      path: `/api/public/exports/trail/${token}`,
      expiresAt: new Date(payload.exp).toISOString(),
      jti: payload.jti,
      exportKey: payload.key,
      correlationIds: cids,
      limit: check.limit,
      resume: data.resume,
      capability: cap,
    };
  });

/** Estimativa de linhas/bytes antes de iniciar o download grande. */
export const estimateTrailExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        correlationIds: z.array(z.string().min(1).max(200)).min(1).max(50),
        format: z.enum(["csv", "json"]).default("csv"),
        includeArchive: z.boolean().default(false),
        from: z.string().max(40).nullable().default(null),
        to: z.string().max(40).nullable().default(null),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    const cap = await loadCapability(context);
    if (!cap.canExport) throw new Error("Sem permissão para exports assinados.");
    const ctx = context as AuthedContext & { supabase: any };

    const countIn = async (table: string) => {
      let q = ctx.supabase
        .from(table)
        .select("id", { count: "exact", head: true })
        .in("correlation_id", data.correlationIds);
      if (data.from) q = q.gte("created_at", data.from);
      if (data.to) q = q.lte("created_at", data.to);
      const { count } = await q;
      return count ?? 0;
    };

    const rows =
      (await countIn("notification_attempt_log")) +
      (data.includeArchive ? await countIn("notification_attempt_log_archive") : 0);

    // média observada: ~320 B/linha em CSV e ~420 B/linha em JSON.
    const perRow = data.format === "csv" ? 320 : 420;
    const capped = Math.min(rows, cap.maxRows);
    return {
      rows,
      cappedRows: capped,
      estimatedBytes: capped * perRow,
      willTruncate: rows > cap.maxRows,
      maxRows: cap.maxRows,
    };
  });

/** Checkpoints do usuário (downloads em andamento/interrompidos). */
export const listExportCheckpoints = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const ctx = context as AuthedContext & { supabase: any };
    const { data, error } = await ctx.supabase
      .from("export_checkpoints")
      .select("*")
      .order("updated_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

/** Descarta um checkpoint (recomeça o export do zero). */
export const deleteExportCheckpoint = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    const ctx = context as AuthedContext & { supabase: any };
    const { error } = await ctx.supabase.from("export_checkpoints").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

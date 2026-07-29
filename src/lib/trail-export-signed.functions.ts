import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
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
});

/**
 * Gera uma URL assinada (HMAC, expira em minutos) para baixar a trilha de
 * um ou vários correlation_ids em um único arquivo consolidado, servido por
 * streaming — o servidor nunca materializa o payload inteiro em memória.
 */
export const createSignedTrailExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Schema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const secret = process.env.EXPORT_SIGNING_SECRET;
    if (!secret) throw new Error("EXPORT_SIGNING_SECRET não configurado");

    const now = Date.now();
    const payload: SignedExportPayload = {
      cids: [...new Set(data.correlationIds)],
      offset: data.offset,
      limit: data.limit,
      format: data.format,
      includeArchive: data.includeArchive,
      from: data.from,
      to: data.to,
      sources: data.sources,
      errorTypes: data.errorTypes,
      search: data.search,
      uid: context.userId,
      email: (context.claims as { email?: string } | undefined)?.email ?? null,
      iat: now,
      exp: now + data.ttlSeconds * 1000,
      jti: crypto.randomUUID(),
    };

    const token = await signExportToken(payload, secret);
    return {
      path: `/api/public/exports/trail/${token}`,
      expiresAt: new Date(payload.exp).toISOString(),
      jti: payload.jti,
      correlationIds: payload.cids,
    };
  });

/**
 * Server functions para histórico de status de integrações
 * (`api_status_history`). Somente admins via RLS.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const StatusEnum = z.enum(["ok", "degraded", "down", "not_configured", "checking"]);

const PushInput = z.object({
  key: z.string().min(1).max(120),
  status: StatusEnum,
  latencyMs: z.number().int().nullable().optional(),
  detail: z.string().nullable().optional(),
  ts: z.string().optional(),
});

export const pushApiSampleCloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => PushInput.parse(data))
  .handler(async ({ data, context }) => {
    const { error } = await context.supabase.from("api_status_history").insert({
      integration_key: data.key,
      status: data.status,
      latency_ms: data.latencyMs ?? null,
      detail: data.detail ?? null,
      ts: data.ts ?? new Date().toISOString(),
    });
    if (error) throw new Error(error.message);
    return { ok: true };
  });

export const listApiHistoryCloud = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        windowMs: z.number().int().min(60_000).max(1000 * 60 * 60 * 24 * 90),
        key: z.string().optional(),
        limit: z.number().int().min(1).max(5000).default(2000),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const cutoff = new Date(Date.now() - data.windowMs).toISOString();
    let q = context.supabase
      .from("api_status_history")
      .select("integration_key, status, latency_ms, detail, ts")
      .gte("ts", cutoff)
      .order("ts", { ascending: false })
      .limit(data.limit);
    if (data.key) q = q.eq("integration_key", data.key);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const backfillApiHistoryCloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        samples: z
          .array(
            z.object({
              key: z.string().min(1).max(120),
              status: StatusEnum,
              latencyMs: z.number().int().nullable().optional(),
              detail: z.string().nullable().optional(),
              ts: z.string(),
            }),
          )
          .max(2000),
      })
      .parse(data),
  )
  .handler(async ({ data, context }) => {
    if (!data.samples.length) return { inserted: 0 };
    const rows = data.samples.map((s) => ({
      integration_key: s.key,
      status: s.status,
      latency_ms: s.latencyMs ?? null,
      detail: s.detail ?? null,
      ts: s.ts,
    }));
    const { error, count } = await context.supabase
      .from("api_status_history")
      .insert(rows, { count: "exact" });
    if (error) throw new Error(error.message);
    return { inserted: count ?? rows.length };
  });

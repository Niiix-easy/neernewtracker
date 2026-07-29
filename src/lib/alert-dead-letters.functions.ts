/**
 * Server functions do Admin para a fila de dead-letter de alertas:
 * listagem com busca por canal/motivo, reprocessamento manual (um a um ou
 * em lote) e reprocessamento automático dos pendentes.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

type Ctx = { supabase: any; userId: string };

export const listAlertDeadLetters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        channel: z.string().max(40).nullable().default(null),
        status: z.enum(["pending", "resolved", "all"]).default("pending"),
        search: z.string().max(200).nullable().default(null),
        limit: z.number().int().min(1).max(200).default(50),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);

    let q = ctx.supabase
      .from("alert_dead_letters")
      .select(
        "id, integration_key, channel, metric, correlation_id, attempts, last_error, status, created_at, resolved_at, payload",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.channel) q = q.eq("channel", data.channel);
    if (data.status !== "all") q = q.eq("status", data.status);
    if (data.search) {
      const term = `%${data.search}%`;
      q = q.or(`last_error.ilike.${term},metric.ilike.${term},correlation_id.ilike.${term}`);
    }

    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    const counts = { pending: 0, resolved: 0, byChannel: {} as Record<string, number> };
    for (const r of rows ?? []) {
      if (r.status === "pending") counts.pending += 1;
      if (r.status === "resolved") counts.resolved += 1;
      counts.byChannel[r.channel] = (counts.byChannel[r.channel] ?? 0) + 1;
    }
    return { rows: rows ?? [], counts };
  });

/** Reprocessa itens selecionados (manual). */
export const replayAlertDeadLetters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).min(1).max(50) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { replayDeadLetter } = await import("@/lib/alert-dead-letter-replay.server");

    const { data: rows, error } = await supabaseAdmin
      .from("alert_dead_letters")
      .select("id, channel, metric, correlation_id, payload, status, attempts")
      .in("id", data.ids);
    if (error) throw new Error(error.message);

    const results = [];
    for (const row of rows ?? []) {
      results.push(
        await replayDeadLetter(supabaseAdmin as never, row as never, {
          mode: "manual_replay",
          actorUserId: ctx.userId,
        }),
      );
    }
    return {
      processed: results.length,
      delivered: results.filter((r) => r.delivered && !r.skipped).length,
      skipped: results.filter((r) => r.skipped).length,
      results,
    };
  });

/** Reprocessa automaticamente todos os pendentes (opcionalmente de um canal). */
export const autoReplayAlertDeadLetters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        channel: z.string().max(40).nullable().default(null),
        reason: z.string().max(200).nullable().default(null),
        max: z.number().int().min(1).max(100).default(20),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { replayPendingDeadLetters } = await import("@/lib/alert-dead-letter-replay.server");
    return replayPendingDeadLetters(supabaseAdmin as never, {
      channel: data.channel,
      reason: data.reason,
      max: data.max,
      mode: "auto_replay",
      actorUserId: ctx.userId,
    });
  });

/** Marca itens como resolvidos sem reenviar. */
export const resolveAlertDeadLetters = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const { error } = await ctx.supabase
      .from("alert_dead_letters")
      .update({ status: "resolved", resolved_at: new Date().toISOString(), resolved_by: ctx.userId })
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    return { ok: true, resolved: data.ids.length };
  });

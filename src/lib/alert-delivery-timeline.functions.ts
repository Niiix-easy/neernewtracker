/**
 * Server functions da linha do tempo de entrega de alertas (Admin).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  buildAlertTimeline,
  summarizeTimeline,
  type AttemptRow,
  type DeadLetterRow,
} from "@/lib/alert-delivery-timeline";

type Ctx = { supabase: any; userId: string };

export const getAlertDeliveryTimeline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        windowHours: z.number().int().min(1).max(720).default(24),
        channel: z.string().max(40).nullable().default(null),
        correlationId: z.string().max(200).nullable().default(null),
        /** Busca livre no motivo da falha (erro da tentativa ou do dead-letter). */
        reason: z.string().max(200).nullable().default(null),
        onlyRateLimited: z.boolean().default(false),
        onlyReplays: z.boolean().default(false),
        limit: z.number().int().min(1).max(2000).default(500),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);
    const since = new Date(Date.now() - data.windowHours * 3_600_000).toISOString();

    let attemptsQ = ctx.supabase
      .from("alert_delivery_attempts")
      .select(
        "id, channel, metric, correlation_id, attempt_no, status, http_status, latency_ms, backoff_ms, next_attempt_at, error, created_at, mode, replay_of, actor_user_id",
      )
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.channel) attemptsQ = attemptsQ.eq("channel", data.channel);
    if (data.correlationId) attemptsQ = attemptsQ.eq("correlation_id", data.correlationId);

    let dlQ = ctx.supabase
      .from("alert_dead_letters")
      .select("id, channel, metric, correlation_id, status, attempts, last_error, created_at, resolved_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    if (data.channel) dlQ = dlQ.eq("channel", data.channel);
    if (data.correlationId) dlQ = dlQ.eq("correlation_id", data.correlationId);

    const [{ data: attempts, error: aErr }, { data: dls, error: dErr }] = await Promise.all([
      attemptsQ,
      dlQ,
    ]);
    if (aErr) throw new Error(aErr.message);
    if (dErr) throw new Error(dErr.message);

    let groups = buildAlertTimeline((attempts ?? []) as AttemptRow[], (dls ?? []) as DeadLetterRow[]);
    if (data.reason) {
      const needle = data.reason.toLowerCase();
      const dlMatch = new Set(
        ((dls ?? []) as DeadLetterRow[])
          .filter((d) => (d.last_error ?? "").toLowerCase().includes(needle))
          .map((d) => `${d.correlation_id ?? "(sem correlação)"}::${d.channel}`),
      );
      groups = groups.filter(
        (g) =>
          dlMatch.has(g.key) ||
          g.events.some((e) => (e.error ?? "").toLowerCase().includes(needle)),
      );
    }
    if (data.onlyRateLimited) groups = groups.filter((g) => g.rateLimited > 0);
    if (data.onlyReplays) groups = groups.filter((g) => g.manualReplays + g.autoReplays > 0);

    return { since, groups: groups.slice(0, 200), summary: summarizeTimeline(groups) };
  });

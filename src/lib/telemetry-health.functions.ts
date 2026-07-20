/**
 * Estatísticas de saúde da telemetria (Sentry/Logtail).
 * - Contagem de falhas/sucessos por janela configurável.
 * - Último erro por provedor com timestamp.
 * - Cálculo de alerta quando o provedor está com falhas contínuas
 *   por mais de X minutos.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const inputSchema = z
  .object({
    windowMinutes: z.number().int().min(1).max(1440).default(60),
    alertMinutes: z.number().int().min(1).max(1440).default(15),
  })
  .default({ windowMinutes: 60, alertMinutes: 15 });

export type TelemetryProviderHealth = {
  provider: "sentry" | "logtail";
  total: number;
  failures: number;
  successes: number;
  successRate: number;
  lastEventAt: string | null;
  lastFailureAt: string | null;
  lastError: string | null;
  lastStatus: number | null;
  consecutiveFailures: number;
  minutesSinceLastSuccess: number | null;
  alert: boolean;
};

export const getTelemetryHealth = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => inputSchema.parse(raw))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.windowMinutes * 60_000).toISOString();
    const providers: Array<"sentry" | "logtail"> = ["sentry", "logtail"];
    const out: TelemetryProviderHealth[] = [];

    for (const provider of providers) {
      const { data: rows, error } = await context.supabase
        .from("telemetry_delivery_log")
        .select("ok, attempts, last_status, last_error, event_name, created_at")
        .eq("provider", provider)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw new Error(error.message);

      const list = rows ?? [];
      const failures = list.filter((r) => !r.ok).length;
      const successes = list.length - failures;
      const lastEventAt = list[0]?.created_at ?? null;
      const lastFailure = list.find((r) => !r.ok);
      const lastSuccess = list.find((r) => r.ok);

      let consecutiveFailures = 0;
      for (const r of list) {
        if (r.ok) break;
        consecutiveFailures++;
      }

      const minutesSinceLastSuccess = lastSuccess
        ? Math.round((Date.now() - new Date(lastSuccess.created_at).getTime()) / 60_000)
        : list.length > 0
          ? Math.round((Date.now() - new Date(list[list.length - 1].created_at).getTime()) / 60_000)
          : null;

      const alert =
        consecutiveFailures >= 3 &&
        minutesSinceLastSuccess !== null &&
        minutesSinceLastSuccess >= data.alertMinutes;

      out.push({
        provider,
        total: list.length,
        failures,
        successes,
        successRate: list.length ? successes / list.length : 1,
        lastEventAt,
        lastFailureAt: lastFailure?.created_at ?? null,
        lastError: lastFailure?.last_error ?? null,
        lastStatus: lastFailure?.last_status ?? null,
        consecutiveFailures,
        minutesSinceLastSuccess,
        alert,
      });
    }

    return { windowMinutes: data.windowMinutes, alertMinutes: data.alertMinutes, providers: out };
  });

const listSchema = z
  .object({
    provider: z.enum(["sentry", "logtail"]).optional(),
    onlyFailures: z.boolean().default(false),
    limit: z.number().int().min(1).max(500).default(100),
  })
  .default({ onlyFailures: false, limit: 100 });

export const listTelemetryDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => listSchema.parse(raw))
  .handler(async ({ data, context }) => {
    let q = context.supabase
      .from("telemetry_delivery_log")
      .select("id, provider, ok, attempts, last_status, last_error, event_name, created_at")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.provider) q = q.eq("provider", data.provider);
    if (data.onlyFailures) q = q.eq("ok", false);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

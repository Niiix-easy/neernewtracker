/**
 * MÓDULO INDEPENDENTE — Alertas de SLA (server functions admin-only).
 * Toca `rollup_sla_alerts`, lê `rollup_sla_profiles` e `campaign_rollup_runs`.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import { buildSlaDays, summarizeSla, type SlaRunLike } from "@/lib/rollup-sla";
import type { SlaProfile } from "@/lib/sla-profiles";
import { evaluateSlaAlert, isWithinCooldown, validateAlertNote, type SlaAlertRow } from "@/lib/sla-alerts";
import { auditColumns, buildAuditTrace, pickClientIp } from "@/lib/sla-action-audit";

/** Coleta IP, user agent, fuso e e-mail do ator para a trilha de auditoria. */
async function collectTrace(
  claims: unknown,
  tz: { timezone?: string; tzOffsetMinutes?: number },
) {
  const { getRequestHeader } = await import("@tanstack/react-start/server");
  const ip = pickClientIp({
    "cf-connecting-ip": getRequestHeader("cf-connecting-ip") ?? null,
    "x-forwarded-for": getRequestHeader("x-forwarded-for") ?? null,
    "x-real-ip": getRequestHeader("x-real-ip") ?? null,
    "true-client-ip": getRequestHeader("true-client-ip") ?? null,
  });
  return buildAuditTrace({
    ip,
    userAgent: getRequestHeader("user-agent") ?? null,
    timezone: tz.timezone ?? null,
    tzOffsetMinutes: tz.tzOffsetMinutes ?? null,
    email: (claims as any)?.email ?? null,
    source: "ui",
  });
}

/* eslint-disable @typescript-eslint/no-explicit-any */

const AUDIT_COLUMNS =
  "ack_actor_email,ack_ip,ack_user_agent,ack_timezone,ack_tz_offset_minutes,ack_source,resolve_actor_email,resolve_ip,resolve_user_agent,resolve_timezone,resolve_tz_offset_minutes,resolve_source";

const ALERT_COLUMNS =
  "id,profile_id,profile_name,rollup_kind,trigger,condition,severity,observed_delay_hours,observed_failure_rate_pct,threshold_delay_hours,threshold_failure_rate_pct,window_days,scope_source,scope_campaign,acknowledged,acknowledged_at,acknowledged_by,ack_note,resolved,resolved_at,resolved_by,resolution_note,created_at," + AUDIT_COLUMNS;

export const listSlaAlerts = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(100),
        onlyOpen: z.boolean().default(false),
        state: z.enum(["all", "open", "acknowledged", "resolved"]).default("all"),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: SlaAlertRow[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    let q = (context.supabase as any)
      .from("rollup_sla_alerts")
      .select(ALERT_COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.onlyOpen) q = q.eq("acknowledged", false).eq("resolved", false);
    if (data.state === "open") q = q.eq("acknowledged", false).eq("resolved", false);
    if (data.state === "acknowledged") q = q.eq("acknowledged", true).eq("resolved", false);
    if (data.state === "resolved") q = q.eq("resolved", true);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SlaAlertRow[], error: null };
  });

export const acknowledgeSlaAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        note: z.string().max(500).default(""),
        timezone: z.string().max(64).optional(),
        tzOffsetMinutes: z.number().int().min(-840).max(840).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.ack");
    const invalid = validateAlertNote(data.note, "ack");
    if (invalid) return { ok: false, error: invalid };
    const trace = await collectTrace(context.claims, data);
    const { error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .update({
        acknowledged: true,
        acknowledged_by: context.userId,
        acknowledged_at: new Date().toISOString(),
        ack_note: data.note.trim() || null,
        ...auditColumns("ack", trace),
      })
      .eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/** Marca o alerta como resolvido, exigindo a observação do motivo da correção. */
export const resolveSlaAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        id: z.string().uuid(),
        note: z.string().max(500),
        timezone: z.string().max(64).optional(),
        tzOffsetMinutes: z.number().int().min(-840).max(840).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "sla.resolve");
    const invalid = validateAlertNote(data.note, "resolve");
    if (invalid) return { ok: false, error: invalid };
    const now = new Date().toISOString();
    const trace = await collectTrace(context.claims, data);
    const { data: current } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .select("acknowledged")
      .eq("id", data.id)
      .single();
    const { error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .update({
        resolved: true,
        resolved_by: context.userId,
        resolved_at: now,
        resolution_note: data.note.trim(),
        // Resolver implica reconhecer, quando ainda não estava.
        acknowledged: true,
        acknowledged_by: current?.acknowledged ? undefined : context.userId,
        acknowledged_at: current?.acknowledged ? undefined : now,
        ...auditColumns("resolve", trace),
        ...(current?.acknowledged ? {} : auditColumns("ack", trace)),
      })
      .eq("id", data.id);
    return { ok: !error, error: error?.message ?? null };
  });

/**
 * Avalia todos os perfis ativos contra os runs recentes e registra alertas
 * novos (respeitando o intervalo mínimo entre avisos de cada perfil).
 */
export const evaluateSlaBreaches = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ evaluated: number; created: number; skipped: number; alerts: SlaAlertRow[]; error: string | null }> => {
      await assertPermission(context.supabase as any, context.userId, "ops.execute");
      const sb = context.supabase as any;

      const { data: profiles, error: pErr } = await sb
        .from("rollup_sla_profiles")
        .select("*")
        .eq("active", true)
        .eq("alerts_enabled", true);
      if (pErr) return { evaluated: 0, created: 0, skipped: 0, alerts: [], error: pErr.message };

      const list = (profiles ?? []) as SlaProfile[];
      if (list.length === 0) return { evaluated: 0, created: 0, skipped: 0, alerts: [], error: null };

      const maxWindow = Math.max(...list.map((p) => p.window_days));
      const since = new Date(Date.now() - maxWindow * 86_400_000).toISOString();
      const { data: runs, error: rErr } = await sb
        .from("campaign_rollup_runs")
        .select("id,source,status,error,rows_upserted,window_days,started_at,finished_at")
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .limit(1000);
      if (rErr) return { evaluated: 0, created: 0, skipped: 0, alerts: [], error: rErr.message };

      const allRuns = (runs ?? []) as SlaRunLike[];
      const created: SlaAlertRow[] = [];
      let skipped = 0;

      for (const profile of list) {
        const cutoff = Date.now() - profile.window_days * 86_400_000;
        const scoped = allRuns.filter((r) => {
          if (Date.parse(r.started_at) < cutoff) return false;
          if (profile.scope_source && (r as any).source !== profile.scope_source) return false;
          return true;
        });

        const settings = {
          targetHourUtc: profile.target_hour_utc,
          maxDelayHours: profile.max_delay_hours,
          maxFailureRatePct: profile.max_failure_rate_pct,
        };
        const summary = summarizeSla(buildSlaDays(scoped, settings), scoped, settings);

        const draft = evaluateSlaAlert(profile, {
          avgDelayHours: summary.avgDelayHours,
          failureRatePct: summary.failureRatePct,
          totalRuns: summary.totalRuns,
        });
        if (!draft) continue;

        const { data: last } = await sb
          .from("rollup_sla_alerts")
          .select("created_at")
          .eq("profile_id", profile.id)
          .order("created_at", { ascending: false })
          .limit(1);
        const lastAt = (last ?? [])[0]?.created_at ?? null;
        if (isWithinCooldown(profile, lastAt)) {
          skipped += 1;
          continue;
        }

        const { data: inserted, error: iErr } = await sb
          .from("rollup_sla_alerts")
          .insert(draft)
          .select(ALERT_COLUMNS)
          .single();
        if (!iErr && inserted) created.push(inserted as SlaAlertRow);
      }

      return { evaluated: list.length, created: created.length, skipped, alerts: created, error: null };
    },
  );

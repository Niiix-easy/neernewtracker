/**
 * MÓDULO INDEPENDENTE — Saúde dos jobs (server function admin-only).
 * Lê filas e jobs existentes e devolve as linhas normalizadas para agregação.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { JobRow } from "@/lib/jobs-health";

/* eslint-disable @typescript-eslint/no-explicit-any */

export const listJobsHealthRows = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ hours: z.number().int().min(1).max(720).default(72) }).parse(d ?? {}))
  .handler(async ({ data, context }): Promise<{ rows: JobRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const sb = context.supabase as any;
    const since = new Date(Date.now() - data.hours * 3_600_000).toISOString();
    const rows: JobRow[] = [];
    const errors: string[] = [];

    const { data: notif, error: nErr } = await sb
      .from("app_notification_queue")
      .select("id,status,attempts,next_attempt_at,last_error,created_at,delivered_at,correlation_id")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    if (nErr) errors.push(nErr.message);
    for (const r of notif ?? []) {
      rows.push({
        kind: "notification",
        status: r.status,
        createdAt: r.created_at,
        finishedAt: r.delivered_at ?? null,
        nextAttemptAt: r.next_attempt_at ?? null,
        attempts: r.attempts ?? 0,
        error: r.last_error ?? null,
        ref: r.correlation_id ?? r.id,
        logHref: "/admin/notification-queue",
      });
    }

    const { data: retries, error: rErr } = await sb
      .from("rollup_retry_attempts")
      .select("id,job_kind,job_ref,status,attempt_no,next_attempt_at,last_error,duration_ms,created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    if (rErr) errors.push(rErr.message);
    for (const r of retries ?? []) {
      rows.push({
        kind: "rollup_retry",
        status: r.status,
        createdAt: r.created_at,
        finishedAt: r.duration_ms ? new Date(Date.parse(r.created_at) + r.duration_ms).toISOString() : null,
        nextAttemptAt: r.next_attempt_at ?? null,
        attempts: r.attempt_no ?? 0,
        error: r.last_error ?? null,
        ref: r.job_ref ?? r.id,
        logHref: "/admin/retry-log",
      });
    }

    const { data: exports, error: eErr } = await sb
      .from("campaign_export_jobs")
      .select("id,status,error,created_at,finished_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(500);
    if (eErr) errors.push(eErr.message);
    for (const r of exports ?? []) {
      rows.push({
        kind: "campaign_export",
        status: r.status,
        createdAt: r.created_at,
        finishedAt: r.finished_at ?? null,
        nextAttemptAt: null,
        attempts: 1,
        error: r.error ?? null,
        ref: r.id,
        logHref: "/admin/export-monitor",
      });
    }

    return { rows, error: errors.length ? errors.join(" | ") : null };
  });

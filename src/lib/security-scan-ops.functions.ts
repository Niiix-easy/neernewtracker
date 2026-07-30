/**
 * MÓDULO INDEPENDENTE — Operações de scan de segurança: ações em lote,
 * agendamento, histórico de execuções e notificações (Slack/webhook/interno).
 *
 * Fail-closed: somente admin. Toda ação registra correlation id na auditoria.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  buildScanView,
  type AcceptedRef,
  type ScanLogRow,
} from "@/lib/security-scan-view";
import {
  buildSecurityAuditRecord,
  buildSecurityCorrelationId,
  SECURITY_AUDIT_ROUTE,
  type SecurityAuditAction,
} from "@/lib/security-action-audit";
import {
  buildScanNotifyMessage,
  buildSlackPayload,
  buildWebhookPayload,
  deepLink,
  selectNewFindings,
  type ScanNotifyInput,
} from "@/lib/security-scan-notify";
import {
  computeNextRun,
  DEFAULT_SCHEDULE,
  validateSchedule,
  type ScheduleConfig,
} from "@/lib/security-scan-schedule";
import { sanitizeNote } from "@/lib/security-decision-notes";
import {
  applyExportFilter,
  buildPageCsv,
  buildPageJson,
  paginate,
  type ExportableFinding,
} from "@/lib/security-export-paging";

/* eslint-disable @typescript-eslint/no-explicit-any */

async function audit(
  supabase: any,
  input: {
    action: SecurityAuditAction;
    correlationId: string;
    internalIds: string[];
    details: string;
    actorId: string;
    actorEmail?: string | null;
    extra?: Record<string, unknown>;
  },
) {
  try {
    await supabase.from("admin_sensitive_audit").insert(buildSecurityAuditRecord(input));
  } catch {
    /* auditoria nunca bloqueia */
  }
}

async function loadFindings(supabase: any) {
  const [{ data: log }, { data: exceptions }] = await Promise.all([
    supabase
      .from("security_findings_log")
      .select("scanner_name,internal_id,finding_name,severity,status,rationale,handled_at")
      .order("handled_at", { ascending: false })
      .limit(2000),
    supabase
      .from("security_exceptions")
      .select("scanner_name,internal_id,rationale,decided_by,decided_at")
      .eq("active", true),
  ]);
  return buildScanView((log ?? []) as ScanLogRow[], (exceptions ?? []) as AcceptedRef[]);
}

async function loadSchedule(supabase: any): Promise<ScheduleConfig & { id?: string; last_run_at?: string | null }> {
  const { data } = await supabase
    .from("security_scan_schedule")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  return { ...DEFAULT_SCHEDULE, ...(data ?? {}) } as any;
}

/** Envia a notificação pelos canais habilitados. Nunca lança. */
async function logDelivery(
  supabase: any,
  row: {
    correlation_id: string;
    kind: string;
    channel: string;
    status: "sent" | "failed" | "skipped";
    http_status?: number | null;
    error?: string | null;
    target?: string | null;
    internal_ids?: string[];
    payload?: unknown;
    actor_id?: string | null;
  },
) {
  try {
    await supabase.from("security_notify_deliveries").insert({
      ...row,
      internal_ids: row.internal_ids ?? [],
      payload: (row.payload ?? {}) as any,
    });
  } catch {
    /* registro de entrega nunca bloqueia */
  }
}

async function dispatchNotification(
  supabase: any,
  input: ScanNotifyInput & { actorId?: string | null },
): Promise<{ sent: string[]; skipped: string[] }> {
  const sent: string[] = [];
  const skipped: string[] = [];
  const cfg = await loadSchedule(supabase);
  const msg = buildScanNotifyMessage(input);
  if (!msg.shouldSend) return { sent, skipped: ["sem_novidade"] };
  const link = deepLink(input.appUrl);

  if (cfg.notify_slack) {
    const url = process.env.SECURITY_SLACK_WEBHOOK_URL;
    const slackPayload = buildSlackPayload(msg, link);
    const base = {
      correlation_id: input.correlationId,
      kind: input.kind,
      channel: "slack",
      internal_ids: input.internalIds ?? [],
      payload: { slack: slackPayload, internal: { subject: msg.subject, text: msg.text, correlation_id: input.correlationId } },
      actor_id: input.actorId ?? null,
    };
    if (!url) {
      skipped.push("slack_sem_url");
      await logDelivery(supabase, { ...base, status: "failed", error: "SECURITY_SLACK_WEBHOOK_URL ausente" });
    } else {
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(slackPayload),
        });
        res.ok ? sent.push("slack") : skipped.push(`slack_http_${res.status}`);
        await logDelivery(supabase, {
          ...base,
          status: res.ok ? "sent" : "failed",
          http_status: res.status,
          error: res.ok ? null : `HTTP ${res.status}`,
        });
      } catch (e) {
        skipped.push("slack_erro_rede");
        await logDelivery(supabase, {
          ...base,
          status: "failed",
          error: e instanceof Error ? e.message : "erro de rede",
        });
      }
    }
  }

  if (cfg.notify_webhook && cfg.webhook_url) {
    const webhookPayload = buildWebhookPayload(input, msg);
    const base = {
      correlation_id: input.correlationId,
      kind: input.kind,
      channel: "webhook",
      target: cfg.webhook_url,
      internal_ids: input.internalIds ?? [],
      payload: { webhook: webhookPayload },
      actor_id: input.actorId ?? null,
    };
    try {
      const res = await fetch(cfg.webhook_url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(webhookPayload),
      });
      res.ok ? sent.push("webhook") : skipped.push(`webhook_http_${res.status}`);
      await logDelivery(supabase, {
        ...base,
        status: res.ok ? "sent" : "failed",
        http_status: res.status,
        error: res.ok ? null : `HTTP ${res.status}`,
      });
    } catch (e) {
      skipped.push("webhook_erro_rede");
      await logDelivery(supabase, {
        ...base,
        status: "failed",
        error: e instanceof Error ? e.message : "erro de rede",
      });
    }
  }

  if (cfg.notify_internal) {
    try {
      const { data: admins } = await supabase.from("user_roles").select("user_id").eq("role", "admin");
      const list = (admins ?? []) as Array<{ user_id: string }>;
      if (list.length) {
        await supabase.from("app_notification_queue").insert(
          list.map((a) => ({
            user_id: a.user_id,
            kind: `security_${input.kind}`,
            sender: "security-scan",
            subject: msg.subject,
            body: msg.text,
            correlation_id: input.correlationId,
            payload: { severity: msg.severity, internal_ids: input.internalIds ?? [] } as any,
            status: "pending",
          })),
        );
        sent.push(`interno:${list.length}`);
      }
      await logDelivery(supabase, {
        correlation_id: input.correlationId,
        kind: input.kind,
        channel: "internal",
        status: list.length ? "sent" : "skipped",
        target: `interno:${list.length}`,
        internal_ids: input.internalIds ?? [],
        payload: { internal: { subject: msg.subject, text: msg.text, correlation_id: input.correlationId } },
        actor_id: input.actorId ?? null,
      });
    } catch (e) {
      skipped.push("interno_erro");
      await logDelivery(supabase, {
        correlation_id: input.correlationId,
        kind: input.kind,
        channel: "internal",
        status: "failed",
        error: e instanceof Error ? e.message : "erro interno",
        internal_ids: input.internalIds ?? [],
        payload: { internal: { subject: msg.subject, text: msg.text, correlation_id: input.correlationId } },
        actor_id: input.actorId ?? null,
      });
    }
  }

  return { sent, skipped };
}

/* ------------------------------------------------------------------ */
/* Ações em lote                                                       */
/* ------------------------------------------------------------------ */

const bulkItemSchema = z.object({
  scanner_name: z.string().min(1).max(60).default("agent_security"),
  internal_id: z.string().min(1).max(160),
  finding_name: z.string().max(200).nullable().optional(),
  severity: z.string().max(20).nullable().optional(),
  rationale: z.string().min(10).max(2000),
  note: z.string().max(4000).nullable().optional(),
});

export const bulkUpdateFindings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        mode: z.enum(["accept", "revoke"]),
        items: z.array(bulkItemSchema).min(1).max(200),
        appUrl: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId(
      data.mode === "accept" ? "secbulkacc" : "secbulkrev",
    );
    const decidedAt = new Date().toISOString();
    const outcomes: Array<{ internal_id: string; ok: boolean; error?: string | null }> = [];

    for (const item of data.items) {
      try {
        if (data.mode === "accept") {
          const { error } = await (context.supabase as any).from("security_exceptions").upsert(
            {
              scanner_name: item.scanner_name,
              internal_id: item.internal_id,
              finding_name: item.finding_name ?? null,
              rationale: item.rationale,
              notes: item.note ? sanitizeNote(item.note) : null,
              notes_updated_by: item.note ? context.userId : null,
              notes_updated_at: item.note ? decidedAt : null,
              active: true,
              decided_by: context.userId,
              decided_at: decidedAt,
            },
            { onConflict: "scanner_name,internal_id" },
          );
          if (error) throw new Error(error.message);
        } else {
          const { error } = await (context.supabase as any)
            .from("security_exceptions")
            .update({
              active: false,
              decided_by: context.userId,
              decided_at: decidedAt,
              ...(item.note
                ? { notes: sanitizeNote(item.note), notes_updated_by: context.userId, notes_updated_at: decidedAt }
                : {}),
            })
            .eq("scanner_name", item.scanner_name)
            .eq("internal_id", item.internal_id);
          if (error) throw new Error(error.message);
        }
        outcomes.push({ internal_id: item.internal_id, ok: true });
      } catch (e) {
        outcomes.push({
          internal_id: item.internal_id,
          ok: false,
          error: e instanceof Error ? e.message : "erro desconhecido",
        });
      }
    }

    const okIds = outcomes.filter((o) => o.ok).map((o) => o.internal_id);

    await audit(context.supabase, {
      action: data.mode === "accept" ? "finding_accepted" : "finding_unaccepted",
      correlationId,
      internalIds: okIds,
      details:
        `Ação em lote (${data.mode}) sobre ${data.items.length} internal_id(s); ` +
        `${okIds.length} concluído(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { failures: outcomes.filter((o) => !o.ok) },
    });

    const notify = await dispatchNotification(context.supabase, {
      kind: data.mode === "accept" ? "finding_accepted" : "finding_unaccepted",
      correlationId,
      internalIds: okIds,
      actor: (context.claims as any)?.email ?? "admin",
      rationale: data.items[0]?.rationale ?? null,
      appUrl: data.appUrl,
    });

    return { correlationId, outcomes, notify };
  });

/* ------------------------------------------------------------------ */
/* Agendamento                                                         */
/* ------------------------------------------------------------------ */

export const getScanSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({}).passthrough().parse(d ?? {}))
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const cfg = await loadSchedule(context.supabase);
    return { schedule: cfg };
  });

export const saveScanSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        frequency: z.enum(["hourly", "every_6h", "daily", "weekly"]),
        window_start_hour: z.number().int().min(0).max(23),
        window_end_hour: z.number().int().min(0).max(23),
        timezone: z.string().min(1).max(60),
        notify_slack: z.boolean(),
        notify_webhook: z.boolean(),
        notify_internal: z.boolean(),
        webhook_url: z.string().max(400).nullable().optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const errors = validateSchedule(data as any);
    if (errors.length) throw new Error(errors.join(" "));

    const current = await loadSchedule(context.supabase);
    const nextRun = computeNextRun({ cfg: data as any, lastRunAt: current.last_run_at ?? null });
    const correlationId = buildSecurityCorrelationId("secsched");

    const payload = {
      ...data,
      webhook_url: data.webhook_url?.trim() || null,
      next_run_at: nextRun ? nextRun.toISOString() : null,
      updated_by: context.userId,
    };

    const { error } = (current as any).id
      ? await (context.supabase as any)
          .from("security_scan_schedule")
          .update(payload)
          .eq("id", (current as any).id)
      : await (context.supabase as any).from("security_scan_schedule").insert(payload);
    if (error) throw new Error(error.message);

    await audit(context.supabase, {
      action: "schedule_updated",
      correlationId,
      internalIds: [],
      details: `Agendamento salvo: ${data.enabled ? "ativo" : "inativo"}, ${data.frequency}, janela ${data.window_start_hour}h–${data.window_end_hour}h.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { next_run_at: payload.next_run_at },
    });

    return { ok: true, correlationId, next_run_at: payload.next_run_at };
  });

/* ------------------------------------------------------------------ */
/* Histórico de execuções                                              */
/* ------------------------------------------------------------------ */

export const listScanRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(200).default(50) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: rows, error } = await (context.supabase as any)
      .from("security_scan_runs")
      .select(
        "id,correlation_id,source,status,started_at,finished_at,total_findings,remaining_findings,accepted_findings,snapshot,notes",
      )
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (error) return { runs: [], error: error.message };
    return { runs: rows ?? [], error: null as string | null };
  });

/** Registra uma execução com snapshot e dispara alerta se houver novidade. */
export const recordScanRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        source: z.enum(["manual", "scheduled", "ci"]).default("manual"),
        notes: z.string().max(400).optional(),
        appUrl: z.string().max(300).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId("secrun");
    const startedAt = new Date().toISOString();
    const findings = await loadFindings(context.supabase);
    const remaining = findings.filter((f) => f.status === "open" && !f.accepted);

    const snapshot = findings.map((f) => ({
      internal_id: f.internal_id,
      scanner_name: f.scanner_name,
      finding_name: f.finding_name,
      severity: f.severity,
      status: f.status,
      accepted: f.accepted,
    }));

    const { data: baseline } = await (context.supabase as any)
      .from("security_finding_baseline")
      .select("internal_id");
    const news = selectNewFindings(
      remaining.map((f) => ({ internal_id: f.internal_id, severity: f.severity })),
      ((baseline ?? []) as Array<{ internal_id: string }>).map((b) => b.internal_id),
    );

    await (context.supabase as any).from("security_scan_runs").insert({
      correlation_id: correlationId,
      source: data.source,
      status: "completed",
      started_at: startedAt,
      finished_at: new Date().toISOString(),
      total_findings: findings.length,
      remaining_findings: remaining.length,
      accepted_findings: findings.filter((f) => f.accepted).length,
      snapshot: snapshot as any,
      triggered_by: context.userId,
      notes: data.notes ?? null,
    });

    const notify = await dispatchNotification(context.supabase, {
      kind: "scan_completed",
      correlationId,
      source: data.source,
      remaining: remaining.length,
      total: findings.length,
      newFindings: news,
      appUrl: data.appUrl,
    });

    await audit(context.supabase, {
      action: "rescan_triggered",
      correlationId,
      internalIds: news.map((n) => n.internal_id),
      details: `Execução registrada (${data.source}): ${remaining.length} restante(s), ${news.length} novo(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { notify },
    });

    return { correlationId, total: findings.length, remaining: remaining.length, newFindings: news, notify };
  });

/* ------------------------------------------------------------------ */
/* Exportação paginada                                                 */
/* ------------------------------------------------------------------ */

export const exportFindingsPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format: z.enum(["csv", "json"]).default("csv"),
        page: z.number().int().min(1).max(10000).default(1),
        pageSize: z.number().int().min(1).max(1000).default(200),
        internalIds: z.array(z.string().max(160)).max(1000).default([]),
        severities: z.array(z.string().max(20)).max(10).default([]),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const findings = await loadFindings(context.supabase);
    const { data: noteRows } = await (context.supabase as any)
      .from("security_exceptions")
      .select("internal_id,notes");
    const notes = new Map<string, string>(
      ((noteRows ?? []) as Array<{ internal_id: string; notes: string | null }>)
        .filter((r) => r.notes)
        .map((r) => [r.internal_id, r.notes as string]),
    );
    const rows: ExportableFinding[] = findings.map((f) => ({
      internal_id: f.internal_id,
      scanner_name: f.scanner_name,
      finding_name: f.finding_name,
      severity: f.severity,
      status: f.status,
      accepted: f.accepted,
      accepted_rationale: f.accepted_rationale ?? null,
      note: notes.get(f.internal_id) ?? null,
      handled_at: f.handled_at ?? null,
    }));

    const filtered = applyExportFilter(rows, {
      internalIds: data.internalIds,
      severities: data.severities,
      pageSize: data.pageSize,
    });
    const page = paginate(filtered, data.page, data.pageSize);
    const correlationId = buildSecurityCorrelationId("secpage");

    const content =
      data.format === "csv"
        ? buildPageCsv(page)
        : JSON.stringify(
            buildPageJson(page, {
              filter: { internalIds: data.internalIds, severities: data.severities },
              correlationId,
            }),
            null,
            2,
          );

    if (page.page === 1) {
      await audit(context.supabase, {
        action: "scan_exported",
        correlationId,
        internalIds: data.internalIds,
        details: `Exportação paginada ${data.format.toUpperCase()}: ${page.total} achado(s) em ${page.pageCount} página(s).`,
        actorId: context.userId,
        actorEmail: (context.claims as any)?.email ?? null,
        extra: { severities: data.severities, page_size: page.pageSize, route: SECURITY_AUDIT_ROUTE },
      });
    }

    return {
      correlationId,
      content,
      page: page.page,
      pageCount: page.pageCount,
      pageSize: page.pageSize,
      total: page.total,
      hasNext: page.hasNext,
    };
  });

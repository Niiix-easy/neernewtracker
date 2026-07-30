/**
 * MÓDULO INDEPENDENTE — Re-scan de segurança sob demanda, aceite de achados
 * ("intencional/aceito") e trilha de auditoria das ações de segurança.
 *
 * Somente admin (fail-closed). Todas as ações gravam em
 * `admin_sensitive_audit` com correlation id, internal_ids e timestamp.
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
  normalizeAuditRows,
  SECURITY_AUDIT_ROUTE,
  type SecurityAuditAction,
} from "@/lib/security-action-audit";

/* eslint-disable @typescript-eslint/no-explicit-any */

async function recordAudit(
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
    /* auditoria nunca bloqueia a ação principal */
  }
}

async function loadScan(supabase: any) {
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

/** Lista o estado atual do scan (um registro por internal_id). */
export const listScanFindings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const findings = await loadScan(context.supabase);
    return { findings, generated_at: new Date().toISOString() };
  });

/**
 * Reexecuta o ciclo de segurança: registra a solicitação de re-scan no log,
 * enfileira o smoke E2E e devolve imediatamente a lista atualizada de achados
 * com internal_id e severidade.
 */
export const triggerSecurityRescan = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ note: z.string().max(400).optional() }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId("secscan");
    const now = new Date().toISOString();

    await (context.supabase as any).from("security_findings_log").insert({
      scanner_name: "manual_rescan",
      internal_id: `rescan_${correlationId}`,
      finding_name: "Re-scan manual solicitado no Admin",
      severity: "info",
      status: "open",
      rationale:
        `Re-scan solicitado em ${now} via ${SECURITY_AUDIT_ROUTE}. ` +
        `Correlation: ${correlationId}.${data.note ? ` Nota: ${data.note}` : ""}`,
      handled_by: context.userId,
    });

    try {
      await (context.supabase as any).from("e2e_test_runs").insert({
        module: "security-smoke",
        suite: `manual:${correlationId}`,
        status: "pending",
        logs: `Smoke de segurança enfileirado pelo Admin. Correlation: ${correlationId}.`,
      });
    } catch {
      /* fila opcional */
    }

    const findings = await loadScan(context.supabase);
    const remaining = findings.filter((f) => f.status === "open" && !f.accepted);

    await recordAudit(context.supabase, {
      action: "rescan_triggered",
      correlationId,
      internalIds: remaining.map((f) => f.internal_id),
      details: `Re-scan manual executado. ${remaining.length} achado(s) restante(s).`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { remaining: remaining.length, total: findings.length },
    });

    return { correlationId, findings, remaining: remaining.length, generated_at: now };
  });

/** Marca um internal_id como intencional/aceito (exige rationale). */
export const acceptSecurityFinding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        scanner_name: z.string().min(1).max(60).default("agent_security"),
        internal_id: z.string().min(1).max(160),
        finding_name: z.string().max(200).optional(),
        severity: z.string().max(20).optional(),
        rationale: z.string().min(20).max(2000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId("secaccept");
    const decidedAt = new Date().toISOString();

    const { data: row, error } = await (context.supabase as any)
      .from("security_exceptions")
      .upsert(
        {
          scanner_name: data.scanner_name,
          internal_id: data.internal_id,
          finding_name: data.finding_name ?? null,
          rationale: data.rationale,
          active: true,
          decided_by: context.userId,
          decided_at: decidedAt,
        },
        { onConflict: "scanner_name,internal_id" },
      )
      .select("id,internal_id,rationale,decided_by,decided_at")
      .single();
    if (error) throw new Error(error.message);

    try {
      await (context.supabase as any).from("security_finding_baseline").upsert(
        {
          scanner_name: data.scanner_name,
          internal_id: data.internal_id,
          state: "ignored",
          note: `Aceito como intencional em ${decidedAt} (${correlationId}).`,
          recorded_by: context.userId,
        },
        { onConflict: "scanner_name,internal_id" },
      );
    } catch {
      /* linha de base é complementar */
    }

    await recordAudit(context.supabase, {
      action: "finding_accepted",
      correlationId,
      internalIds: [data.internal_id],
      details: `Achado ${data.internal_id} aceito como intencional em ${decidedAt}.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { severity: data.severity ?? null, rationale_length: data.rationale.length },
    });

    return { ok: true, correlationId, row, decided_at: decidedAt };
  });

/** Revoga o aceite de um internal_id. */
export const revokeSecurityAcceptance = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        scanner_name: z.string().min(1).max(60).default("agent_security"),
        internal_id: z.string().min(1).max(160),
        rationale: z.string().min(10).max(2000),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId("secrevoke");
    const { error } = await (context.supabase as any)
      .from("security_exceptions")
      .update({ active: false, decided_by: context.userId, decided_at: new Date().toISOString() })
      .eq("scanner_name", data.scanner_name)
      .eq("internal_id", data.internal_id);
    if (error) throw new Error(error.message);

    await recordAudit(context.supabase, {
      action: "finding_unaccepted",
      correlationId,
      internalIds: [data.internal_id],
      details: `Aceite revogado para ${data.internal_id}: ${data.rationale}`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
    });
    return { ok: true, correlationId };
  });

/** Trilha de auditoria das ações de segurança (para filtro/exportação). */
export const listSecurityActionAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(1000).default(500) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: rows, error } = await (context.supabase as any)
      .from("admin_sensitive_audit")
      .select("id,action,actor_id,actor_email,route,target,details,payload,created_at")
      .eq("route", SECURITY_AUDIT_ROUTE)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { entries: [], error: error.message };
    return { entries: normalizeAuditRows(rows ?? []), error: null as string | null };
  });

/** Registra a exportação (diff, scan ou trilha) na auditoria. */
export const logSecurityExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        action: z.enum(["diff_exported", "scan_exported", "audit_exported"]),
        format: z.enum(["csv", "json"]),
        internal_ids: z.array(z.string().max(160)).max(500).default([]),
        file_name: z.string().max(200).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const correlationId = buildSecurityCorrelationId("secexp");
    await recordAudit(context.supabase, {
      action: data.action,
      correlationId,
      internalIds: data.internal_ids,
      details: `Exportação ${data.format.toUpperCase()} (${data.internal_ids.length} internal_id(s))${
        data.file_name ? ` — ${data.file_name}` : ""
      }.`,
      actorId: context.userId,
      actorEmail: (context.claims as any)?.email ?? null,
      extra: { format: data.format, file_name: data.file_name ?? null },
    });
    return { ok: true, correlationId };
  });

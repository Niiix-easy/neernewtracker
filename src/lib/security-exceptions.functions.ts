/**
 * MÓDULO INDEPENDENTE — Server functions das exceções de segurança, da linha
 * de base (allowlist de internal_ids já tratados), do relatório antes/depois e
 * das notificações de achados novos.
 *
 * Somente admin (fail-closed).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  applyAllowlist,
  buildBeforeAfterReport,
  buildNewFindingsMessage,
  detectNewFindings,
  parseAllowlist,
  type FindingLike,
} from "@/lib/security-allowlist";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type SecurityExceptionRow = {
  id: string;
  scanner_name: string;
  internal_id: string;
  finding_name: string | null;
  rationale: string;
  migration_path: string | null;
  migration_url: string | null;
  active: boolean;
  decided_by: string | null;
  decided_at: string;
  created_at: string;
};

const EX_COLUMNS =
  "id,scanner_name,internal_id,finding_name,rationale,migration_path,migration_url,active,decided_by,decided_at,created_at";

export const listSecurityExceptions = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await (context.supabase as any)
      .from("security_exceptions")
      .select(EX_COLUMNS)
      .order("decided_at", { ascending: false })
      .limit(300);
    if (error) return { rows: [] as SecurityExceptionRow[], error: error.message };
    return { rows: (data ?? []) as SecurityExceptionRow[], error: null as string | null };
  });

export const upsertSecurityException = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        scanner_name: z.string().min(1).max(60),
        internal_id: z.string().min(1).max(160),
        finding_name: z.string().max(200).optional(),
        rationale: z.string().min(10).max(2000),
        migration_path: z.string().max(300).optional(),
        migration_url: z.string().url().max(500).optional().or(z.literal("")),
        active: z.boolean().default(true),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await (context.supabase as any)
      .from("security_exceptions")
      .upsert(
        {
          scanner_name: data.scanner_name,
          internal_id: data.internal_id,
          finding_name: data.finding_name ?? null,
          rationale: data.rationale,
          migration_path: data.migration_path ?? null,
          migration_url: data.migration_url || null,
          active: data.active,
          decided_by: context.userId,
          decided_at: new Date().toISOString(),
        },
        { onConflict: "scanner_name,internal_id" },
      )
      .select(EX_COLUMNS)
      .single();
    if (error) throw new Error(error.message);
    return { row: row as SecurityExceptionRow };
  });

export const deleteSecurityException = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await (context.supabase as any)
      .from("security_exceptions")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/* ------------------------- Linha de base / allowlist ------------------------ */

export const listSecurityBaseline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await (context.supabase as any)
      .from("security_finding_baseline")
      .select("id,scanner_name,internal_id,state,note,migration_path,created_at")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) return { rows: [], error: error.message };
    return { rows: data ?? [], error: null as string | null };
  });

/** Registra os internal_ids da allowlist como linha de base (já tratados). */
export const recordSecurityBaseline = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        scanner_name: z.string().min(1).max(60).default("agent_security"),
        allowlist: z.string().min(1).max(4000),
        state: z.enum(["fixed", "ignored"]).default("fixed"),
        note: z.string().max(600).optional(),
        migration_path: z.string().max(300).optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const ids = parseAllowlist(data.allowlist);
    if (!ids.length) throw new Error("allowlist vazia");
    const { error } = await (context.supabase as any).from("security_finding_baseline").upsert(
      ids.map((internal_id) => ({
        scanner_name: data.scanner_name,
        internal_id,
        state: data.state,
        note: data.note ?? null,
        migration_path: data.migration_path ?? null,
        recorded_by: context.userId,
      })),
      { onConflict: "scanner_name,internal_id" },
    );
    if (error) throw new Error(error.message);
    return { ok: true, recorded: ids.length, ids };
  });

/**
 * Modo allowlist: seleciona no log de achados somente os internal_ids
 * informados e devolve o relatório antes/depois desses ids.
 */
export const buildAllowlistDiffReport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ allowlist: z.string().min(1).max(4000) }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const ids = parseAllowlist(data.allowlist);
    const { data: rows, error } = await (context.supabase as any)
      .from("security_findings_log")
      .select("scanner_name,internal_id,finding_name,severity,status,rationale,handled_at")
      .in("internal_id", ids)
      .order("handled_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);

    const list = (rows ?? []) as Array<FindingLike & { handled_at: string }>;
    const current = new Map<string, FindingLike>();
    const previous = new Map<string, FindingLike>();
    for (const r of list) {
      if (!current.has(r.internal_id)) current.set(r.internal_id, r);
      else if (!previous.has(r.internal_id)) previous.set(r.internal_id, r);
    }
    const report = buildBeforeAfterReport([...previous.values()], [...current.values()], ids);
    const selection = applyAllowlist([...current.values()], ids);
    return {
      allowlist: ids,
      missing: selection.missing,
      entries: report.entries,
      summary: report.summary,
      generated_at: new Date().toISOString(),
    };
  });

/**
 * Compara os achados abertos com a linha de base + exceções e registra/alerta
 * os achados inéditos (fila interna de notificação).
 */
export const notifyNewSecurityFindings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        minSeverity: z.enum(["info", "warn", "error", "critical"]).default("warn"),
        adminBaseUrl: z.string().max(300).optional(),
        dryRun: z.boolean().default(false),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const [{ data: findings }, { data: baseline }, { data: exceptions }] = await Promise.all([
      (context.supabase as any)
        .from("security_findings_log")
        .select("scanner_name,internal_id,finding_name,severity,status,handled_at")
        .order("handled_at", { ascending: false })
        .limit(2000),
      (context.supabase as any).from("security_finding_baseline").select("scanner_name,internal_id,state"),
      (context.supabase as any)
        .from("security_exceptions")
        .select("scanner_name,internal_id")
        .eq("active", true),
    ]);

    // mantém só o registro mais recente por internal_id
    const latest = new Map<string, FindingLike>();
    for (const r of ((findings ?? []) as FindingLike[])) {
      const key = `${r.scanner_name}:${r.internal_id}`;
      if (!latest.has(key)) latest.set(key, r);
    }

    const alerts = detectNewFindings(
      [...latest.values()],
      (baseline ?? []) as any[],
      (exceptions ?? []) as any[],
      { minSeverity: data.minSeverity },
    );

    if (!alerts.length || data.dryRun) {
      return { alerts, notified: 0, dryRun: data.dryRun, correlationId: null as string | null };
    }

    const correlationId = `sec-new-${Date.now().toString(36)}`;
    const msg = buildNewFindingsMessage(alerts, correlationId, data.adminBaseUrl ?? null);

    const { data: admins } = await (context.supabase as any)
      .from("user_roles")
      .select("user_id")
      .eq("role", "admin");
    const list = (admins ?? []) as Array<{ user_id: string }>;
    if (list.length) {
      await (context.supabase as any).from("app_notification_queue").insert(
        list.map((a) => ({
          user_id: a.user_id,
          kind: "security_new_finding",
          sender: "security-scan",
          subject: msg.subject,
          body: msg.text,
          correlation_id: correlationId,
          payload: { alerts } as any,
          status: "pending",
        })),
      );
    }

    await (context.supabase as any).from("security_new_finding_alerts").insert(
      alerts.map((a) => ({
        scanner_name: a.scanner_name,
        internal_id: a.internal_id,
        finding_name: a.finding_name,
        severity: a.severity,
        correlation_id: correlationId,
        channels: ["internal"] as any,
      })),
    );

    return { alerts, notified: list.length, dryRun: false, correlationId };
  });

export const listNewFindingAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await (context.supabase as any)
      .from("security_new_finding_alerts")
      .select("id,scanner_name,internal_id,finding_name,severity,correlation_id,acknowledged_at,created_at")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) return { rows: [], error: error.message };
    return { rows: data ?? [], error: null as string | null };
  });

export const ackNewFindingAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ ids: z.array(z.string().uuid()).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await (context.supabase as any)
      .from("security_new_finding_alerts")
      .update({ acknowledged_at: new Date().toISOString(), acknowledged_by: context.userId })
      .in("id", data.ids);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

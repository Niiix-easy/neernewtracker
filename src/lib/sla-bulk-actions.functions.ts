/**
 * MÓDULO INDEPENDENTE — Server functions das ações em lote de SLA.
 *
 * Reconhece/resolve vários alertas de uma vez respeitando o RBAC
 * (`sla.ack` / `sla.resolve`) e gravando o traço de auditoria completo
 * (usuário, e-mail, IP, user agent, fuso e origem "bulk").
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import {
  BULK_MAX,
  bulkPermission,
  chunkIds,
  previewBulkAction,
  validateBulkNote,
  type BulkAction,
  type BulkPreview,
  type BulkResult,
} from "@/lib/sla-bulk-actions";
import { auditColumns, buildAuditTrace, pickClientIp } from "@/lib/sla-action-audit";
import {
  DEDUPE_WINDOW_SECONDS,
  RUNNING_LOCK_SECONDS,
  decideClaim,
  dedupeKey,
  duplicateMessage,
  idempotencyAuditBlock,
  lockedMessage,
  type ClaimRow,
} from "@/lib/sla-bulk-idempotency";
import type { SlaAlertRow } from "@/lib/sla-alerts";

/* eslint-disable @typescript-eslint/no-explicit-any */

const PREVIEW_COLUMNS =
  "id,profile_name,condition,severity,acknowledged,resolved,rollup_kind,trigger,created_at";

const BulkInput = z.object({
  ids: z.array(z.string().uuid()).min(1).max(BULK_MAX),
  action: z.enum(["ack", "resolve"]),
  note: z.string().max(500).default(""),
  timezone: z.string().max(64).optional(),
  tzOffsetMinutes: z.number().int().min(-840).max(840).optional(),
});

/** Prévia do lote: quais alertas serão alterados e quais serão ignorados. */
export const previewBulkSlaAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({ ids: z.array(z.string().uuid()).min(1).max(BULK_MAX), action: z.enum(["ack", "resolve"]) })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<BulkPreview> => {
    const action = data.action as BulkAction;
    await assertPermission(context.supabase as any, context.userId, bulkPermission(action));
    const { data: rows, error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .select(PREVIEW_COLUMNS)
      .in("id", data.ids);
    if (error)
      return { action, requested: data.ids.length, willChange: [], willSkip: [], missing: [], error: error.message };
    return previewBulkAction((rows ?? []) as SlaAlertRow[], data.ids, action);
  });


export const bulkHandleSlaAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => BulkInput.parse(d))
  .handler(async ({ data, context }): Promise<BulkResult & { error: string | null }> => {
    const action = data.action as BulkAction;
    await assertPermission(context.supabase as any, context.userId, bulkPermission(action));

    const noteError = validateBulkNote(data.note, action);
    if (noteError)
      return { action, requested: data.ids.length, updated: 0, skipped: 0, failed: 0, errors: [noteError], error: noteError };

    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const headers = {
      "cf-connecting-ip": getRequestHeader("cf-connecting-ip") ?? null,
      "x-forwarded-for": getRequestHeader("x-forwarded-for") ?? null,
      "x-real-ip": getRequestHeader("x-real-ip") ?? null,
      "true-client-ip": getRequestHeader("true-client-ip") ?? null,
    };
    const trace = buildAuditTrace({
      ip: pickClientIp(headers),
      userAgent: getRequestHeader("user-agent") ?? null,
      timezone: data.timezone ?? null,
      tzOffsetMinutes: data.tzOffsetMinutes ?? null,
      email: (context.claims as any)?.email ?? null,
      source: "bulk",
    });

    const sb = context.supabase as any;
    const now = new Date().toISOString();
    const note = data.note.trim();

    // --- Idempotência: dedup por janela + bloqueio de execução concorrente ---
    const key = dedupeKey({ action, ids: data.ids, note });
    const { data: claimRows } = await sb
      .from("sla_bulk_claims")
      .select("id,user_id,action,dedupe_key,ids_count,status,result,window_seconds,created_at,finished_at")
      .eq("user_id", context.userId)
      .gte("created_at", new Date(Date.now() - Math.max(DEDUPE_WINDOW_SECONDS, RUNNING_LOCK_SECONDS) * 1000).toISOString())
      .order("created_at", { ascending: false })
      .limit(50);

    const decision = decideClaim((claimRows ?? []) as ClaimRow[], {
      key,
      window: DEDUPE_WINDOW_SECONDS,
      lock: RUNNING_LOCK_SECONDS,
    });

    const auditIdem = (claimId: string | null) =>
      idempotencyAuditBlock({
        key,
        claimId,
        decision: decision.kind,
        window: DEDUPE_WINDOW_SECONDS,
        lock: RUNNING_LOCK_SECONDS,
      });

    if (decision.kind === "locked") {
      const msg = lockedMessage(decision);
      await sb.from("admin_sensitive_audit").insert({
        action: "sla_bulk_blocked_concurrent",
        actor_id: context.userId,
        route: "/admin/sla-history",
        target: `rollup_sla_alerts:${data.ids.length} alerta(s)`,
        details: msg,
        payload: { action, requested: data.ids.length, ...auditIdem(decision.claimId) },
      });
      return { action, requested: data.ids.length, updated: 0, skipped: 0, failed: 0, errors: [msg], error: msg };
    }

    if (decision.kind === "duplicate") {
      const msg = duplicateMessage(decision);
      const prev = (decision.result ?? {}) as Partial<BulkResult>;
      await sb.from("admin_sensitive_audit").insert({
        action: "sla_bulk_deduplicated",
        actor_id: context.userId,
        route: "/admin/sla-history",
        target: `rollup_sla_alerts:${data.ids.length} alerta(s)`,
        details: msg,
        payload: { action, requested: data.ids.length, ...auditIdem(decision.claimId) },
      });
      return {
        action,
        requested: data.ids.length,
        updated: prev.updated ?? 0,
        skipped: prev.skipped ?? 0,
        failed: prev.failed ?? 0,
        errors: [msg],
        error: null,
      };
    }

    const { data: claim } = await sb
      .from("sla_bulk_claims")
      .insert({
        user_id: context.userId,
        action,
        dedupe_key: key,
        ids_count: data.ids.length,
        status: "running",
        window_seconds: DEDUPE_WINDOW_SECONDS,
      })
      .select("id")
      .single();
    const claimId: string | null = claim?.id ?? null;

    const finishClaim = async (status: "done" | "failed", result: unknown) => {
      if (!claimId) return;
      await sb
        .from("sla_bulk_claims")
        .update({ status, result: result as any, finished_at: new Date().toISOString() })
        .eq("id", claimId)
        .eq("user_id", context.userId);
    };


    // Somente alertas que ainda não estão no estado final entram na atualização.
    const { data: current, error: readErr } = await sb
      .from("rollup_sla_alerts")
      .select("id,acknowledged,resolved")
      .in("id", data.ids);
    if (readErr) {
      await finishClaim("failed", { updated: 0, skipped: 0, failed: data.ids.length });
      return { action, requested: data.ids.length, updated: 0, skipped: 0, failed: data.ids.length, errors: [readErr.message], error: readErr.message };
    }

    const rows = (current ?? []) as Array<{ id: string; acknowledged: boolean; resolved: boolean }>;
    const eligible = rows
      .filter((r) => (action === "resolve" ? !r.resolved : !r.acknowledged && !r.resolved))
      .map((r) => r.id);
    const skipped = rows.length - eligible.length;
    const missing = data.ids.length - rows.length;

    if (eligible.length === 0) {
      await finishClaim("done", { updated: 0, skipped, failed: missing });
      return {
        action,
        requested: data.ids.length,
        updated: 0,
        skipped,
        failed: missing,
        errors: missing > 0 ? ["Alguns alertas não foram encontrados."] : [],
        error: null,
      };
    }


    const patch: Record<string, unknown> =
      action === "resolve"
        ? {
            resolved: true,
            resolved_by: context.userId,
            resolved_at: now,
            resolution_note: note,
            acknowledged: true,
            ...auditColumns("resolve", trace),
          }
        : {
            acknowledged: true,
            acknowledged_by: context.userId,
            acknowledged_at: now,
            ack_note: note || null,
            ...auditColumns("ack", trace),
          };

    let updated = 0;
    let failed = missing;
    const errors: string[] = [];

    for (const block of chunkIds(eligible)) {
      // Ao resolver, quem ainda não tinha ack recebe ack no mesmo momento.
      const notAcked = rows.filter((r) => block.includes(r.id) && !r.acknowledged).map((r) => r.id);
      const { data: done, error } = await sb
        .from("rollup_sla_alerts")
        .update(patch)
        .in("id", block)
        .select("id");
      if (error) {
        failed += block.length;
        errors.push(error.message);
        continue;
      }
      updated += (done ?? []).length;

      if (action === "resolve" && notAcked.length > 0) {
        await sb
          .from("rollup_sla_alerts")
          .update({ acknowledged_by: context.userId, acknowledged_at: now, ...auditColumns("ack", trace) })
          .in("id", notAcked);
      }
    }

    // Trilha administrativa da ação em lote (sem dados sensíveis).
    await sb.from("admin_sensitive_audit").insert({
      action: action === "resolve" ? "sla_bulk_resolve" : "sla_bulk_ack",
      actor_id: context.userId,
      route: "/admin/sla-history",
      target: `rollup_sla_alerts:${updated} alerta(s)`,
      details: `Ação em lote (${action}) em ${updated} alerta(s); ${skipped} ignorado(s).`,
      payload: {
        action,
        requested: data.ids.length,
        updated,
        skipped,
        failed,
        ip: trace.ip,
        user_agent: trace.userAgent,
        timezone: trace.timezone,
        tz_offset_minutes: trace.tzOffsetMinutes,
        actor_email: trace.actorEmail,
        ...auditIdem(claimId),
      },
    });

    await finishClaim(errors.length > 0 ? "failed" : "done", { updated, skipped, failed });

    return { action, requested: data.ids.length, updated, skipped, failed, errors, error: errors[0] ?? null };

  });

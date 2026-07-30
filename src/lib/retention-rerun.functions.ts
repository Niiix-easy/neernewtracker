/**
 * MÓDULO INDEPENDENTE — Reexecução manual do cleanup de retenção a partir de
 * uma execução registrada, com proteção de idempotência (claim único por
 * execução/usuário/janela) e auditoria em `admin_sensitive_audit`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  buildRerunAuditRow,
  buildRerunClaimKey,
  decideRerun,
  rerunBlockedMessage,
  type RerunClaim,
} from "@/lib/retention-rerun";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RerunResponse = {
  ok: boolean;
  blocked: boolean;
  reason: string | null;
  correlationId: string | null;
  summary: Record<string, any> | null;
  claimKey: string;
};

export const rerunRetentionCleanup = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ runId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<RerunResponse> => {
    await assertAdmin(context.supabase, context.userId);
    const supabase = context.supabase as any;
    const claimKey = buildRerunClaimKey(data.runId, context.userId);

    // 1) Idempotência: tenta criar o claim; conflito significa duplicata.
    const { data: existing } = await supabase
      .from("retention_rerun_claims")
      .select("claim_key,status,correlation_id,created_at,result")
      .eq("claim_key", claimKey)
      .maybeSingle();

    const decision = decideRerun((existing ?? null) as RerunClaim | null);
    if (!decision.proceed) {
      const msg = rerunBlockedMessage(decision);
      try {
        await supabase.from("admin_sensitive_audit").insert(
          buildRerunAuditRow({
            actorId: context.userId,
            runId: data.runId,
            claimKey,
            correlationId: decision.claim.correlation_id ?? null,
            outcome: "blocked",
            detail: msg,
          }),
        );
      } catch {
        /* ignore */
      }
      return {
        ok: false,
        blocked: true,
        reason: msg,
        correlationId: decision.claim.correlation_id ?? null,
        summary: (decision.claim.result ?? null) as Record<string, any> | null,
        claimKey,
      };
    }

    const { error: claimErr } = await supabase.from("retention_rerun_claims").insert({
      claim_key: claimKey,
      run_id: data.runId,
      user_id: context.userId,
      status: "running",
    });
    if (claimErr) {
      return {
        ok: false,
        blocked: true,
        reason: "Outra reexecução acabou de ser iniciada para esta execução.",
        correlationId: null,
        summary: null,
        claimKey,
      };
    }

    try {
      await supabase.from("admin_sensitive_audit").insert(
        buildRerunAuditRow({
          actorId: context.userId,
          runId: data.runId,
          claimKey,
          correlationId: null,
          outcome: "started",
        }),
      );
    } catch {
      /* ignore */
    }

    // 2) Executa o cleanup marcando o vínculo com a execução original.
    try {
      const { runRetentionCleanup } = await import("@/lib/retention.functions");
      const summary = await runRetentionCleanup(supabase, {
        source: "manual",
        actorId: context.userId,
        rerunOf: data.runId,
      });
      const correlationId = (summary as any)?.correlation_id ?? null;

      await supabase
        .from("retention_rerun_claims")
        .update({ status: "done", correlation_id: correlationId, result: summary as any })
        .eq("claim_key", claimKey);

      try {
        await supabase.from("admin_sensitive_audit").insert(
          buildRerunAuditRow({
            actorId: context.userId,
            runId: data.runId,
            claimKey,
            correlationId,
            outcome: "success",
            summary: summary as any,
          }),
        );
      } catch {
        /* ignore */
      }

      return {
        ok: true,
        blocked: false,
        reason: null,
        correlationId,
        summary: summary as Record<string, any>,
        claimKey,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      await supabase
        .from("retention_rerun_claims")
        .update({ status: "error", result: { error: msg } as any })
        .eq("claim_key", claimKey);
      try {
        await supabase.from("admin_sensitive_audit").insert(
          buildRerunAuditRow({
            actorId: context.userId,
            runId: data.runId,
            claimKey,
            correlationId: null,
            outcome: "error",
            detail: msg.slice(0, 300),
          }),
        );
      } catch {
        /* ignore */
      }
      return { ok: false, blocked: false, reason: msg, correlationId: null, summary: null, claimKey };
    }
  });

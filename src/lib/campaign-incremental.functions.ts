/**
 * MÓDULO INDEPENDENTE — recálculo incremental de campaign_metrics.
 *
 * Recalcula apenas a janela de datas informada (opcionalmente fatiada em
 * blocos), evitando recomputar períodos inteiros. Independente do rollup
 * diário: se este módulo falhar, o cron e as demais telas seguem funcionando.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import { chunkRange, normalizeRange, daysInRange } from "@/lib/campaign-range";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type IncrementalChunkResult = {
  from: string;
  to: string;
  rowsUpserted: number;
  error: string | null;
};

export const rollupCampaignRange = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        chunkDays: z.number().int().min(1).max(60).default(7),
      })
      .parse(d),
  )
  .handler(
    async ({
      data,
      context,
    }): Promise<{ chunks: IncrementalChunkResult[]; rowsUpserted: number; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;

      let range;
      try {
        range = normalizeRange(data.from, data.to);
      } catch (e) {
        return { chunks: [], rowsUpserted: 0, error: e instanceof Error ? e.message : "janela inválida" };
      }

      const startedAt = new Date().toISOString();
      const chunks: IncrementalChunkResult[] = [];
      let total = 0;
      let firstError: string | null = null;

      for (const c of chunkRange(range, data.chunkDays)) {
        const { data: res, error } = await supabase.rpc("rollup_campaign_metrics_range", {
          _from: c.from,
          _to: c.to,
        });
        const first = Array.isArray(res) ? res[0] : res;
        const rows = Number(first?.rows_upserted ?? 0);
        if (error && !firstError) firstError = error.message;
        if (!error) total += rows;
        chunks.push({ from: c.from, to: c.to, rowsUpserted: error ? 0 : rows, error: error?.message ?? null });
      }

      const actorEmail = (context as any).claims?.email ?? null;

      await supabase.from("campaign_rollup_runs").insert({
        source: "incremental",
        actor_user_id: context.userId,
        actor_email: actorEmail,
        window_days: daysInRange(range),
        rows_upserted: total,
        status: firstError ? "error" : "success",
        error: firstError,
        started_at: startedAt,
        finished_at: new Date().toISOString(),
      });

      await supabase.from("admin_sensitive_audit").insert({
        action: "campaign_metrics_rollup_range",
        actor_id: context.userId,
        actor_email: actorEmail,
        route: "/admin/campaign-incremental",
        target: "campaign_metrics",
        details: `Recálculo incremental ${range.from} → ${range.to} (${chunks.length} bloco(s), ${total} linha(s))`,
        payload: { range, chunks, rows_upserted: total, status: firstError ? "error" : "success" },
      });

      return { chunks, rowsUpserted: total, error: firstError };
    },
  );

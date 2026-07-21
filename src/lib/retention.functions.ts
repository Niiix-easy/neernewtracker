/**
 * Retenção/cleanup automático:
 * - notification_delivery_attempts (concluídas)
 * - admin_sensitive_audit (auditoria antiga)
 * - notification_export_jobs (done/error/canceled)
 * - fiscal_documents (documentos antigos)
 *
 * A rotina é acionada pelo cron `/api/public/hooks/retention-cleanup`
 * ou manualmente por admin.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

export const getRetentionSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("retention_settings").select("*").eq("id", "default").maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  });

const SaveSchema = z.object({
  delivery_attempts_days: z.number().int().min(7).max(730),
  audit_days: z.number().int().min(30).max(1095),
  export_jobs_days: z.number().int().min(1).max(180),
  fiscal_documents_days: z.number().int().min(30).max(1825),
  enabled: z.boolean(),
});

export const saveRetentionSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase
      .from("retention_settings")
      .update({ ...data, updated_by: context.userId })
      .eq("id", "default");
    if (error) throw new Error(error.message);
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        actor_user_id: context.userId,
        action: "retention_settings_save",
        target_type: "retention_settings",
        target_id: "default",
        details: data as any,
      });
    } catch { /* ignore */ }
    return { ok: true };
  });

export async function runRetentionCleanup(supabase: any): Promise<Record<string, number>> {
  const { data: s } = await supabase.from("retention_settings").select("*").eq("id", "default").maybeSingle();
  if (!s || !s.enabled) return { skipped: 1 };
  const now = Date.now();
  const cut = (days: number) => new Date(now - days * 86_400_000).toISOString();
  const summary: Record<string, number> = {};

  const del = async (table: string, days: number, filter?: (q: any) => any) => {
    let q = supabase.from(table).delete({ count: "exact" }).lt("created_at", cut(days));
    if (filter) q = filter(q);
    const { count, error } = await q;
    if (error) return -1;
    return count ?? 0;
  };

  summary.delivery_attempts = await del(
    "notification_delivery_attempts",
    s.delivery_attempts_days,
    (q) => q.in("status", ["ok", "failed", "canceled"]),
  );
  summary.audit = await del("admin_sensitive_audit", s.audit_days);
  summary.export_jobs = await del(
    "notification_export_jobs",
    s.export_jobs_days,
    (q) => q.in("status", ["done", "error", "canceled"]),
  );
  summary.fiscal_documents = await del("fiscal_documents", s.fiscal_documents_days);

  await supabase.from("retention_settings").update({
    last_run_at: new Date().toISOString(),
    last_run_summary: summary,
  }).eq("id", "default");
  return summary;
}

export const runRetentionNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const summary = await runRetentionCleanup(context.supabase);
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        actor_user_id: context.userId,
        action: "retention_cleanup_manual",
        target_type: "retention_settings",
        target_id: "default",
        details: summary as any,
      });
    } catch { /* ignore */ }
    return summary;
  });

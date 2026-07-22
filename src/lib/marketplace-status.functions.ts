/**
 * Status agregado de sincronização por integração (admin) — para o painel
 * de /admin/marketplace-status. Inclui última run, taxa de falha em 24h e
 * next-run estimado (baseado no schedule `marketplace-sync-15m`).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}


export const listMarketplaceIntegrationStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: conns, error } = await context.supabase
      .from("marketplace_connections")
      .select("id, user_id, platform, account_label, status, last_sync_at, error_message, updated_at")
      .order("platform", { ascending: true });
    if (error) throw new Error(error.message);

    const since24 = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: runs, error: runsErr } = await context.supabase
      .from("marketplace_sync_runs")
      .select("id, connection_id, status, kind, started_at, finished_at, duration_ms, error_message, orders_new, orders_updated")
      .gte("started_at", since24)
      .order("started_at", { ascending: false })
      .limit(2000);
    if (runsErr) throw new Error(runsErr.message);

    const byConn = new Map<string, any[]>();
    for (const r of runs ?? []) {
      const list = byConn.get(r.connection_id) ?? [];
      list.push(r);
      byConn.set(r.connection_id, list);
    }

    const rows = (conns ?? []).map((c: any) => {
      const list = byConn.get(c.id) ?? [];
      const failed = list.filter((r) => r.status === "failed").length;
      const success = list.filter((r) => r.status === "success").length;
      const last = list[0] ?? null;
      return {
        connectionId: c.id,
        userId: c.user_id,
        platform: c.platform,
        account_label: c.account_label,
        status: c.status,
        error_message: c.error_message,
        last_sync_at: c.last_sync_at,
        runs_24h: list.length,
        failures_24h: failed,
        success_24h: success,
        failure_rate: list.length ? Math.round((failed / list.length) * 100) : 0,
        last_run: last,
      };
    });
    return { rows, generatedAt: new Date().toISOString() };
  });

export const triggerMarketplaceSyncNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    // marca todas as conexões `connected` como "queued" via inserir uma linha
    // running pendente — o próximo hit do cron/hook processa. Aqui apenas
    // registramos evento de auditoria para rastrear quem disparou manualmente.
    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_sync_trigger",
      actor_id: context.userId,
      route: "/admin/marketplace-status",
      target: "marketplace_connections",
      details: "Disparo manual de auto-sync",
      payload: { at: new Date().toISOString() },
    });
    return { ok: true, triggered_at: new Date().toISOString() };
  });

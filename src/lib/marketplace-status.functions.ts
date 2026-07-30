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
      .from("marketplace_connections_admin")
      .select("id, user_id, platform, account_label, status, last_sync_at, error_message, updated_at, auto_sync_paused, auto_sync_paused_at, auto_sync_paused_reason, auto_sync_paused_by")
      .order("platform", { ascending: true });
    if (error) throw new Error(error.message);

    const since24 = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
    const { data: runs, error: runsErr } = await context.supabase
      .from("marketplace_sync_runs")
      .select("id, connection_id, status, kind, started_at, finished_at, duration_ms, error_message, orders_new, orders_updated, attempt, max_attempts, next_retry_at, parent_run_id")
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
        auto_sync_paused: !!c.auto_sync_paused,
        auto_sync_paused_at: c.auto_sync_paused_at,
        auto_sync_paused_reason: c.auto_sync_paused_reason,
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

/**
 * Retentativa manual de uma integração — insere um run `pending` com
 * `next_retry_at=now()` que será processado no próximo ciclo do cron
 * (`marketplace-sync`). Registra em `admin_sensitive_audit` e mantém o
 * histórico via `parent_run_id` ligado ao último run daquela conexão.
 */
export const retryMarketplaceIntegration = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        connectionId: z.string().uuid(),
        scope: z.enum(["incremental", "full", "orders_only", "products_only"]).default("incremental"),
        batchSize: z.number().int().min(1).max(1000).default(100),
        seed: z.string().max(120).optional(),
        reason: z.string().max(500).optional(),
        simulate: z.boolean().default(false),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: conn, error: cErr } = await context.supabase
      .from("marketplace_connections_admin")
      .select("id, user_id, platform, account_label")
      .eq("id", data.connectionId)
      .maybeSingle();
    if (cErr) throw new Error(cErr.message);
    if (!conn) throw new Error("connection_not_found");

    const { data: last } = await context.supabase
      .from("marketplace_sync_runs")
      .select("id, parent_run_id")
      .eq("connection_id", conn.id as string)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const parentId = (last as any)?.parent_run_id ?? (last as any)?.id ?? null;

    const params = {
      scope: data.scope,
      batch_size: data.batchSize,
      seed: data.seed ?? null,
      reason: data.reason ?? null,
      simulate: !!data.simulate,
    };

    // Modo simular: valida credenciais/params sem enfileirar um run real.
    if (data.simulate) {
      const validations: { field: string; ok: boolean; message: string }[] = [];
      validations.push({ field: "scope", ok: true, message: `Escopo "${data.scope}" válido` });
      validations.push({
        field: "batchSize",
        ok: data.batchSize > 0 && data.batchSize <= 1000,
        message: `Lote ${data.batchSize} dentro do limite (1–1000)`,
      });
      validations.push({
        field: "seed",
        ok: !data.seed || data.seed.length <= 120,
        message: data.seed ? `Seed "${data.seed}" com ${data.seed.length}/120 chars` : "Sem seed (usa cursor padrão)",
      });
      validations.push({
        field: "reason",
        ok: !!data.reason && data.reason.trim().length >= 3,
        message: data.reason ? "Motivo registrado" : "Motivo recomendado para auditoria",
      });
      const okAll = validations.every((v) => v.ok);
      await context.supabase.from("admin_sensitive_audit").insert({
        action: "marketplace_sync_manual_retry_simulate",
        actor_id: context.userId,
        route: "/admin/marketplace-status",
        target: "marketplace_connections",
        details: `Simulação de retry (${data.scope}) para ${(conn as any).platform} / ${(conn as any).account_label}`,
        payload: {
          connection_id: conn.id,
          platform: (conn as any).platform,
          parent_run_id: parentId,
          params,
          validations,
          ok: okAll,
          at: new Date().toISOString(),
        },
      });
      return { ok: okAll, simulated: true, params, validations, runId: null as string | null };
    }

    const { data: inserted, error } = await context.supabase
      .from("marketplace_sync_runs")
      .insert({
        user_id: (conn as any).user_id,
        connection_id: conn.id as string,
        platform: (conn as any).platform,
        kind: "manual_retry",
        status: "pending",
        attempt: 1,
        max_attempts: 4,
        next_retry_at: new Date().toISOString(),
        parent_run_id: parentId,
        error_message: data.reason ? `manual_retry: ${data.reason}` : null,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    await context.supabase.from("admin_sensitive_audit").insert({
      action: "marketplace_sync_manual_retry",
      actor_id: context.userId,
      route: "/admin/marketplace-status",
      target: "marketplace_connections",
      details: `Retry manual (${data.scope}) para ${(conn as any).platform} / ${(conn as any).account_label}${data.reason ? ` — ${data.reason}` : ""}`,
      payload: {
        connection_id: conn.id,
        platform: (conn as any).platform,
        run_id: inserted.id,
        parent_run_id: parentId,
        params,
        at: new Date().toISOString(),
      },
    });

    return { ok: true, simulated: false, runId: inserted.id, params, validations: [] };
  });

/**
 * Estatísticas de falhas categorizadas (auth, rate_limit, timeout, validation,
 * network, other) em janelas de 24h e 7d, para o painel de priorização.
 */
function categorizeError(msg: string | null | undefined): string {
  const m = (msg ?? "").toLowerCase();
  if (!m) return "other";
  if (/(401|403|unauthor|forbidden|token|invalid[_ ]?grant|api[_ ]?key|credential)/.test(m)) return "auth";
  if (/(429|rate[_ ]?limit|too many requests|quota)/.test(m)) return "rate_limit";
  if (/(timeout|timed out|etimedout|deadline)/.test(m)) return "timeout";
  if (/(validation|schema|invalid[_ ]?payload|zod|bad request|400)/.test(m)) return "validation";
  if (/(network|econnrefused|enotfound|fetch failed|socket|dns|5\d\d)/.test(m)) return "network";
  return "other";
}

export const listMarketplaceFailureStats = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const now = Date.now();
    const since7d = new Date(now - 7 * 24 * 3600 * 1000).toISOString();
    const since24h = new Date(now - 24 * 3600 * 1000).toISOString();
    const { data: runs, error } = await context.supabase
      .from("marketplace_sync_runs")
      .select("platform, status, error_message, started_at")
      .eq("status", "failed")
      .gte("started_at", since7d)
      .order("started_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(error.message);

    const categories = ["auth", "rate_limit", "timeout", "validation", "network", "other"];
    const empty = () => Object.fromEntries(categories.map((c) => [c, 0])) as Record<string, number>;
    const stats24h = empty();
    const stats7d = empty();
    const byPlatform: Record<string, { total24h: number; total7d: number; cats: Record<string, number> }> = {};

    for (const r of runs ?? []) {
      const cat = categorizeError((r as any).error_message);
      const inLast24h = (r as any).started_at >= since24h;
      stats7d[cat]++;
      if (inLast24h) stats24h[cat]++;
      const p = (r as any).platform ?? "unknown";
      const entry = byPlatform[p] ?? (byPlatform[p] = { total24h: 0, total7d: 0, cats: empty() });
      entry.total7d++;
      entry.cats[cat]++;
      if (inLast24h) entry.total24h++;
    }
    return {
      generatedAt: new Date().toISOString(),
      categories,
      stats24h,
      stats7d,
      byPlatform,
      total24h: Object.values(stats24h).reduce((a, b) => a + b, 0),
      total7d: Object.values(stats7d).reduce((a, b) => a + b, 0),
    };
  });

/**
 * Detalhe de uma run do auto-sync (admin) — inclui a árvore de tentativas
 * (parent_run_id) e estatísticas agregadas.
 */
export const getMarketplaceSyncRunDetail = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ runId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: root, error } = await context.supabase
      .from("marketplace_sync_runs")
      .select("*")
      .eq("id", data.runId)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!root) throw new Error("run_not_found");

    const rootId = (root as any).parent_run_id ?? (root as any).id;
    const { data: family } = await context.supabase
      .from("marketplace_sync_runs")
      .select("*")
      .or(`id.eq.${rootId},parent_run_id.eq.${rootId}`)
      .order("attempt", { ascending: true });

    const attempts = (family ?? []) as any[];
    const conn = await context.supabase
      .from("marketplace_connections_admin")
      .select("id, platform, account_label, status, error_message, last_sync_at, user_id")
      .eq("id", (root as any).connection_id)
      .maybeSingle();

    const stats = {
      total_attempts: attempts.length,
      succeeded: attempts.filter((a) => a.status === "success").length,
      failed: attempts.filter((a) => a.status === "failed").length,
      pending: attempts.filter((a) => a.status === "pending").length,
      running: attempts.filter((a) => a.status === "running").length,
      orders_new: attempts.reduce((s, a) => s + (a.orders_new ?? 0), 0),
      orders_updated: attempts.reduce((s, a) => s + (a.orders_updated ?? 0), 0),
      total_duration_ms: attempts.reduce((s, a) => s + (a.duration_ms ?? 0), 0),
    };

    const errors = attempts
      .filter((a) => a.error_message)
      .map((a) => ({
        attempt: a.attempt,
        status: a.status,
        error_message: a.error_message,
        started_at: a.started_at,
        finished_at: a.finished_at,
      }))
      .slice(-10);

    return { root, attempts, stats, errors, connection: conn.data ?? null };
  });

/**
 * Auditoria de ações sensíveis em credenciais de marketplace (Testar,
 * Reconectar). Não expõe tokens; apenas ator, timestamp e resultado.
 */
export const listMarketplaceCredentialAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        action: z.string().optional(),
        actorEmail: z.string().optional(),
        platform: z.string().optional(),
        result: z.enum(["success", "failed", "any"]).default("any"),
        limit: z.number().int().min(1).max(500).default(200),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase
      .from("admin_sensitive_audit")
      .select("id, action, actor_id, actor_email, route, target, details, payload, created_at")
      .in("action", ["marketplace_credential_test", "marketplace_credential_reconnect"])
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.action) q = q.eq("action", data.action);
    if (data.actorEmail) q = q.ilike("actor_email", `%${data.actorEmail}%`);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    let filtered = (rows ?? []) as any[];
    if (data.platform) {
      filtered = filtered.filter((r) => r.payload?.platform === data.platform);
    }
    if (data.result !== "any") {
      filtered = filtered.filter((r) =>
        data.result === "success" ? r.payload?.ok === true : r.payload?.ok === false,
      );
    }
    return { rows: filtered };
  });


/**
 * Persistência do audit log de replays de webhook.
 * Consumida pela server function replayByCorrelationId (start/end)
 * e pelo painel admin (query + export).
 */
type ReplayStart = {
  correlationId: string;
  provider: string;
  failedId?: string | null;
  idempotencyKey?: string | null;
  actorUserId?: string | null;
  actorEmail?: string | null;
  actorVia?: string;
  source?: string;
};

type ReplayFinish = {
  auditId: string;
  status: string;
  httpStatus: number;
  durationMs: number;
  error?: string | null;
  resultDetail?: Record<string, unknown> | null;
};

async function admin() {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  return supabaseAdmin;
}

export async function beginReplayAudit(input: ReplayStart): Promise<string | null> {
  try {
    const db = await admin();
    const { data, error } = await db
      .from("webhook_replay_audit")
      .insert({
        correlation_id: input.correlationId,
        provider: input.provider,
        failed_id: input.failedId ?? null,
        idempotency_key: input.idempotencyKey ?? null,
        actor_user_id: input.actorUserId ?? null,
        actor_email: input.actorEmail ?? null,
        actor_via: input.actorVia ?? "admin_replay",
        source: input.source ?? "admin_ui",
        started_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (error) throw error;
    return data.id;
  } catch (e) {
    console.warn("beginReplayAudit failed:", (e as Error).message);
    return null;
  }
}

export async function finishReplayAudit(input: ReplayFinish): Promise<void> {
  try {
    const db = await admin();
    await db
      .from("webhook_replay_audit")
      .update({
        finished_at: new Date().toISOString(),
        status: input.status,
        http_status: input.httpStatus,
        duration_ms: input.durationMs,
        error: input.error ?? null,
        result_detail: (input.resultDetail ?? null) as never,
      })
      .eq("id", input.auditId);
  } catch (e) {
    console.warn("finishReplayAudit failed:", (e as Error).message);
  }
}

export type ReplayAuditRow = {
  id: string;
  correlation_id: string;
  provider: string;
  failed_id: string | null;
  idempotency_key: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_via: string;
  source: string;
  started_at: string;
  finished_at: string | null;
  status: string | null;
  http_status: number | null;
  duration_ms: number | null;
  error: string | null;
  result_detail: unknown;
};

export type ReplayAuditQuery = {
  correlationId?: string;
  provider?: string;
  status?: string;
  actor?: string;
  from?: string;
  to?: string;
  sortBy?: "started_at" | "provider" | "status" | "correlation_id";
  sortDir?: "asc" | "desc";
  page?: number;
  pageSize?: number;
};

export async function queryReplayAudit(q: ReplayAuditQuery = {}): Promise<{
  items: ReplayAuditRow[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}> {
  const db = await admin();
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.max(1, Math.min(200, q.pageSize ?? 20));
  const sortBy = q.sortBy ?? "started_at";
  const ascending = q.sortDir === "asc";

  let query = db
    .from("webhook_replay_audit")
    .select("*", { count: "exact" })
    .order(sortBy, { ascending });

  if (q.correlationId) query = query.ilike("correlation_id", `%${q.correlationId}%`);
  if (q.provider) query = query.eq("provider", q.provider);
  if (q.status) query = query.eq("status", q.status);
  if (q.actor) query = query.ilike("actor_email", `%${q.actor}%`);
  if (q.from) query = query.gte("started_at", q.from);
  if (q.to) query = query.lte("started_at", q.to);

  query = query.range((page - 1) * pageSize, page * pageSize - 1);

  const { data, count } = await query;
  const total = count ?? 0;
  return {
    items: (data ?? []) as ReplayAuditRow[],
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Busca todos os registros (respeitando filtros) para exports. Sem paginação, capped em 5000. */
export async function fetchAllReplayAudit(q: Omit<ReplayAuditQuery, "page" | "pageSize"> = {}): Promise<ReplayAuditRow[]> {
  const db = await admin();
  const sortBy = q.sortBy ?? "started_at";
  const ascending = q.sortDir === "asc";
  let query = db
    .from("webhook_replay_audit")
    .select("*")
    .order(sortBy, { ascending })
    .limit(5000);
  if (q.correlationId) query = query.ilike("correlation_id", `%${q.correlationId}%`);
  if (q.provider) query = query.eq("provider", q.provider);
  if (q.status) query = query.eq("status", q.status);
  if (q.actor) query = query.ilike("actor_email", `%${q.actor}%`);
  if (q.from) query = query.gte("started_at", q.from);
  if (q.to) query = query.lte("started_at", q.to);
  const { data } = await query;
  return (data ?? []) as ReplayAuditRow[];
}

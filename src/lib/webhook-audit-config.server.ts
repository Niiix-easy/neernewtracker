/**
 * Auditoria de configurações de alerta (regras + config de notificações).
 * Registra cada create/update/delete com ator, IP, user-agent e diff.
 *
 * Grava em `webhook_alert_config_audit` (RLS: admins podem visualizar).
 */
import { getRequest } from "@tanstack/react-start/server";
import type { Json } from "@/integrations/supabase/types";

type Action = "create" | "update" | "delete";
type Entity = "alert_rule" | "notification_config";

export type AuditInput = {
  action: Action;
  entity: Entity;
  entityId?: string | null;
  actorUserId: string;
  actorEmail?: string | null;
  kind?: string | null;
  provider?: string | null;
  targetIp?: string | null;
  severity?: string | null;
  before?: unknown;
  after?: unknown;
  operationId?: string | null;
};


/** Extrai IP + user-agent do request atual (server-fn context). */
export function extractActorMeta(): { ip: string | null; ua: string | null } {
  try {
    const req = getRequest();
    const ua = req.headers.get("user-agent");
    const xff = req.headers.get("x-forwarded-for");
    const ip = xff ? xff.split(",")[0]!.trim() : req.headers.get("x-real-ip");
    return { ip: ip ?? null, ua: ua ?? null };
  } catch {
    return { ip: null, ua: null };
  }
}

export async function recordAlertConfigAudit(input: AuditInput): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { ip, ua } = extractActorMeta();
    await supabaseAdmin.from("webhook_alert_config_audit").insert({
      action: input.action,
      entity: input.entity,
      entity_id: input.entityId ?? null,
      actor_user_id: input.actorUserId,
      actor_email: input.actorEmail ?? null,
      actor_ip: ip,
      actor_user_agent: ua ? ua.slice(0, 500) : null,
      kind: input.kind ?? null,
      provider: input.provider ?? null,
      target_ip: input.targetIp ?? null,
      severity: input.severity ?? null,
      before_json: (input.before ?? null) as never,
      after_json: (input.after ?? null) as never,
      operation_id: input.operationId ?? null,
    });
  } catch (e) {
    // Auditoria não deve derrubar a operação principal.
    console.warn("recordAlertConfigAudit failed:", (e as Error).message);
  }
}

export type ConfigAuditRow = {
  id: string;
  action: Action;
  entity: Entity;
  entity_id: string | null;
  actor_user_id: string | null;
  actor_email: string | null;
  actor_ip: string | null;
  actor_user_agent: string | null;
  kind: string | null;
  provider: string | null;
  target_ip: string | null;
  severity: string | null;
  before_json: Json | null;
  after_json: Json | null;
  operation_id: string | null;
  created_at: string;
};

export type ConfigAuditQuery = {
  entity?: Entity;
  action?: Action;
  provider?: string;
  actor?: string;
  from?: string;
  to?: string;
  page?: number;
  pageSize?: number;
  /** Termos de busca (livre) aplicados a kind/provider/target_ip/actor_email/entity_id/operation_id/before/after. */
  q?: string;
  /** "and" (default) exige todos os termos; "or" exige pelo menos um. */
  qMode?: "and" | "or";
  /** Filtra por operação específica (trilha por ator). */
  operationId?: string;
};

const SEARCH_COLS = [
  "kind", "provider", "target_ip", "actor_email", "actor_user_id",
  "entity_id", "operation_id", "severity",
];

/** Escapa vírgulas/parênteses para o formato `or(...)` do PostgREST. */
function esc(v: string): string {
  return v.replace(/[,()"']/g, " ").trim();
}

function tokens(input: string): string[] {
  return input.split(/\s+/).map((t) => t.trim()).filter((t) => t.length > 0).slice(0, 8);
}

export async function queryConfigAudit(q: ConfigAuditQuery): Promise<{
  items: ConfigAuditRow[]; total: number; page: number; pageSize: number; totalPages: number;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 25));

  const build = () => {
    let b = supabaseAdmin.from("webhook_alert_config_audit").select(
      "id, action, entity, entity_id, actor_user_id, actor_email, actor_ip, actor_user_agent, kind, provider, target_ip, severity, before_json, after_json, operation_id, created_at",
      { count: "exact" }
    );
    if (q.entity) b = b.eq("entity", q.entity);
    if (q.action) b = b.eq("action", q.action);
    if (q.provider) b = b.eq("provider", q.provider);
    if (q.actor) b = b.ilike("actor_email", `%${q.actor}%`);
    if (q.operationId) b = b.eq("operation_id", q.operationId);
    if (q.from) b = b.gte("created_at", q.from);
    if (q.to) b = b.lte("created_at", q.to);

    // Busca avançada AND/OR sobre múltiplas colunas
    const terms = q.q ? tokens(q.q) : [];
    if (terms.length > 0) {
      if ((q.qMode ?? "and") === "and") {
        for (const t of terms) {
          const clean = esc(t);
          if (!clean) continue;
          const parts = SEARCH_COLS.map((c) => `${c}.ilike.*${clean}*`).join(",");
          b = b.or(parts);
        }
      } else {
        const parts: string[] = [];
        for (const t of terms) {
          const clean = esc(t);
          if (!clean) continue;
          for (const c of SEARCH_COLS) parts.push(`${c}.ilike.*${clean}*`);
        }
        if (parts.length > 0) b = b.or(parts.join(","));
      }
    }
    return b;
  };

  const from = (page - 1) * pageSize;
  const to = from + pageSize - 1;
  const { data, count, error } = await build().order("created_at", { ascending: false }).range(from, to);
  if (error) throw new Error(error.message);
  const total = count ?? 0;
  return {
    items: (data ?? []) as ConfigAuditRow[],
    total,
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(total / pageSize)),
  };
}

/** Trilha do ator: agrupa por operation_id as últimas operações do ator/email. */
export type ActorTrailEntry = {
  operation_id: string;
  actor_user_id: string | null;
  actor_email: string | null;
  started_at: string;
  finished_at: string;
  count: number;
  entities: string[];
  actions: string[];
  items: ConfigAuditRow[];
};

export async function listActorTrail(
  opts: { actor?: string; operationId?: string; from?: string; to?: string; limit?: number },
): Promise<ActorTrailEntry[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  let b = supabaseAdmin.from("webhook_alert_config_audit").select(
    "id, action, entity, entity_id, actor_user_id, actor_email, actor_ip, actor_user_agent, kind, provider, target_ip, severity, before_json, after_json, operation_id, created_at",
  ).not("operation_id", "is", null).order("created_at", { ascending: false }).limit(Math.min(1000, opts.limit ?? 300));
  if (opts.actor) b = b.ilike("actor_email", `%${opts.actor}%`);
  if (opts.operationId) b = b.eq("operation_id", opts.operationId);
  if (opts.from) b = b.gte("created_at", opts.from);
  if (opts.to) b = b.lte("created_at", opts.to);
  const { data, error } = await b;
  if (error) throw new Error(error.message);
  const rows = (data ?? []) as ConfigAuditRow[];
  const grouped = new Map<string, ConfigAuditRow[]>();
  for (const r of rows) {
    const k = r.operation_id!;
    const arr = grouped.get(k) ?? [];
    arr.push(r);
    grouped.set(k, arr);
  }
  const trails: ActorTrailEntry[] = [];
  for (const [operation_id, items] of grouped) {
    items.sort((a, b) => a.created_at.localeCompare(b.created_at));
    const first = items[0]!;
    const last = items[items.length - 1]!;
    trails.push({
      operation_id,
      actor_user_id: first.actor_user_id,
      actor_email: first.actor_email,
      started_at: first.created_at,
      finished_at: last.created_at,
      count: items.length,
      entities: Array.from(new Set(items.map((i) => i.entity))),
      actions: Array.from(new Set(items.map((i) => i.action))),
      items,
    });
  }
  trails.sort((a, b) => b.finished_at.localeCompare(a.finished_at));
  return trails;
}


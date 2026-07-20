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
};

export async function queryConfigAudit(q: ConfigAuditQuery): Promise<{
  items: ConfigAuditRow[]; total: number; page: number; pageSize: number; totalPages: number;
}> {
  const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
  const page = Math.max(1, q.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, q.pageSize ?? 25));

  const build = () => {
    let b = supabaseAdmin.from("webhook_alert_config_audit").select(
      "id, action, entity, entity_id, actor_user_id, actor_email, actor_ip, actor_user_agent, kind, provider, target_ip, severity, before_json, after_json, created_at",
      { count: "exact" }
    );
    if (q.entity) b = b.eq("entity", q.entity);
    if (q.action) b = b.eq("action", q.action);
    if (q.provider) b = b.eq("provider", q.provider);
    if (q.actor) b = b.ilike("actor_email", `%${q.actor}%`);
    if (q.from) b = b.gte("created_at", q.from);
    if (q.to) b = b.lte("created_at", q.to);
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

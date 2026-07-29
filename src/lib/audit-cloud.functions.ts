/**
 * Server functions para auditoria sensível persistida em `admin_sensitive_audit`.
 * Todas as chamadas exigem admin via RLS (public.has_role(uid, 'admin')).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const ActionEnum = z.enum([
  "resend_notification",
  "export_csv",
  "export_json",
  "export_xlsx",
  "cross_user_access",
  "manual_replay",
  "plan_change",
  "deep_link_rejected",
]);

const LogInput = z.object({
  action: ActionEnum,
  actorId: z.string().nullable().optional(),
  actorEmail: z.string().nullable().optional(),
  route: z.string().default(""),
  target: z.string().nullable().optional(),
  details: z.string().nullable().optional(),
  payload: z.unknown().optional(),
});

export const logSensitiveActionCloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => LogInput.parse(data))
  .handler(async ({ data, context }) => {
    // IP de origem e user agent vêm do request no servidor (não confiáveis se
    // enviados pelo cliente) e são anexados ao payload da auditoria.
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const ip =
      (getRequestHeader("cf-connecting-ip") ||
        getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ||
        getRequestHeader("x-real-ip") ||
        null) ?? null;
    const userAgent = getRequestHeader("user-agent") ?? null;
    const basePayload =
      data.payload && typeof data.payload === "object" && !Array.isArray(data.payload)
        ? (data.payload as Record<string, unknown>)
        : data.payload != null
          ? { value: data.payload }
          : {};

    const { data: row, error } = await context.supabase
      .from("admin_sensitive_audit")
      .insert({
        action: data.action,
        actor_id: data.actorId ?? context.userId,
        actor_email: data.actorEmail ?? null,
        route: data.route ?? "",
        target: data.target ?? null,
        details: data.details ?? null,
        payload: {
          ...basePayload,
          client_ip: ip,
          user_agent: userAgent,
          logged_at: new Date().toISOString(),
        } as never,
      })
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return row;
  });


export const listSensitiveAuditCloud = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ limit: z.number().int().min(1).max(2000).default(500) }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const { data: rows, error } = await context.supabase
      .from("admin_sensitive_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

/**
 * Paginação por cursor (keyset) — evita OFFSET caro em coleções grandes.
 * Retorna itens ordenados por `created_at DESC, id DESC`. O `nextCursor`
 * é `{ createdAt, id }` do último item para navegar para trás no tempo.
 * Filtros de coluna são aplicados no servidor; busca livre continua no
 * cliente sobre a página carregada.
 */
export const listSensitiveAuditPage = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(50),
        cursor: z.object({ createdAt: z.string(), id: z.string() }).nullable().optional(),
        target: z.string().trim().max(200).optional(),
        actorEmail: z.string().trim().max(200).optional(),
        action: ActionEnum.optional(),
        from: z.string().optional(),
        to: z.string().optional(),
      })
      .parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    let query = context.supabase
      .from("admin_sensitive_audit")
      .select("*")
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(data.limit + 1); // +1 sentinela para detectar próxima página
    if (data.target) query = query.ilike("target", `%${data.target}%`);
    if (data.actorEmail) query = query.ilike("actor_email", `%${data.actorEmail}%`);
    if (data.action) query = query.eq("action", data.action);
    if (data.from) query = query.gte("created_at", new Date(`${data.from}T00:00:00`).toISOString());
    if (data.to) query = query.lte("created_at", new Date(`${data.to}T23:59:59.999`).toISOString());
    if (data.cursor) {
      // Keyset: linhas estritamente "abaixo" do cursor na ordenação desc.
      query = query.or(
        `created_at.lt.${data.cursor.createdAt},and(created_at.eq.${data.cursor.createdAt},id.lt.${data.cursor.id})`,
      );
    }
    const { data: rows, error } = await query;
    if (error) throw new Error(error.message);
    const items = rows ?? [];
    const hasMore = items.length > data.limit;
    const trimmed = hasMore ? items.slice(0, data.limit) : items;
    const last = trimmed[trimmed.length - 1];
    return {
      items: trimmed,
      nextCursor: hasMore && last ? { createdAt: last.created_at, id: last.id } : null,
    };
  });

export const clearSensitiveAuditCloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { error } = await context.supabase
      .from("admin_sensitive_audit")
      .delete()
      .not("id", "is", null);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

const BulkInput = z.object({
  entries: z
    .array(
      z.object({
        action: ActionEnum,
        actorId: z.string().nullable().optional(),
        actorEmail: z.string().nullable().optional(),
        route: z.string().default(""),
        target: z.string().nullable().optional(),
        details: z.string().nullable().optional(),
        createdAt: z.string().optional(),
      }),
    )
    .max(1000),
});

export const backfillSensitiveAuditCloud = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => BulkInput.parse(data))
  .handler(async ({ data, context }) => {
    if (data.entries.length === 0) return { inserted: 0 };
    const rows = data.entries.map((e) => ({
      action: e.action,
      actor_id: e.actorId ?? context.userId,
      actor_email: e.actorEmail ?? null,
      route: e.route ?? "",
      target: e.target ?? null,
      details: e.details ?? null,
      created_at: e.createdAt ?? new Date().toISOString(),
    }));
    const { error, count } = await context.supabase
      .from("admin_sensitive_audit")
      .insert(rows, { count: "exact" });
    if (error) throw new Error(error.message);
    return { inserted: count ?? rows.length };
  });

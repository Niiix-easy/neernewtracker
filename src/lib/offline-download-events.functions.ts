/**
 * Emissão e leitura de eventos de download offline (retomável em background).
 *
 * Reutiliza `export_audit_log` com novos valores no campo `phase`:
 *   - offline_started, offline_resumed, offline_canceled,
 *     offline_completed, offline_failed, sha_mismatch.
 *
 * Cada evento cria (ou reutiliza) uma linha ligada ao mesmo `correlation_id`.
 * Ao concluir/falhar/cancelar, dispara webhook para `alert_destinations`
 * categoria `offline_download` (best-effort, não bloqueia a UI).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const PhaseEnum = z.enum([
  "offline_started",
  "offline_resumed",
  "offline_canceled",
  "offline_completed",
  "offline_failed",
  "sha_mismatch",
]);

export const recordOfflineEvent = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      correlationId: z.string().min(1).max(120),
      format: z.enum(["csv", "json", "pdf", "zip", "xlsx", "other"]).default("other"),
      phase: PhaseEnum,
      route: z.string().max(300).default(""),
      filters: z.record(z.string(), z.unknown()).default({}),
      pagesDelivered: z.number().int().min(0).nullable().optional(),
      pagesExpected: z.number().int().min(0).nullable().optional(),
      resumedFromOffset: z.number().int().min(0).nullable().optional(),
      rowCount: z.number().int().min(0).nullable().optional(),
      bytes: z.number().int().min(0).nullable().optional(),
      errorMessage: z.string().max(2000).nullable().optional(),
      shaHash: z.string().max(128).nullable().optional(),
    }).parse(input),
  )
  .handler(async ({ data, context }) => {
    const email = (context.claims as any)?.email ?? null;
    // Status mapping (mantém enum existente do CHECK): offline_* passam a
    // valores canônicos aceitos + o campo `phase` guarda o detalhe.
    const statusMap: Record<string, string> = {
      offline_started: "pending",
      offline_resumed: "pending",
      offline_canceled: "canceled",
      offline_completed: "success",
      offline_failed: "error",
      sha_mismatch: "partial",
    };
    const status = statusMap[data.phase];

    // Formato "xlsx" ainda não está no enum do CHECK — normaliza para "other"
    // no campo `format`; o valor real fica em `filters.__real_format`.
    const format = data.format === "xlsx" ? "other" : data.format;
    const filters = { ...data.filters, ...(data.format === "xlsx" ? { __real_format: "xlsx" } : {}) };

    // Insere uma linha nova por evento (facilita timeline por correlation_id).
    const { data: row, error } = await context.supabase
      .from("export_audit_log")
      .insert({
        user_id: context.userId,
        actor_email: email,
        route: data.route,
        format,
        scope: data.phase,
        filters: filters as never,
        correlation_id: data.correlationId,
        status,
        phase: data.phase,
        pages_delivered: data.pagesDelivered ?? null,
        pages_expected: data.pagesExpected ?? null,
        resumed_from_offset: data.resumedFromOffset ?? null,
        row_count: data.rowCount ?? null,
        bytes: data.bytes ?? null,
        error_message: data.errorMessage ?? null,
        finished_at: ["pending"].includes(status) ? null : new Date().toISOString(),
      } as never)
      .select("id")
      .single();
    if (error) throw new Error(error.message);

    // Dispatch webhook (best-effort) para eventos terminais.
    if (["offline_completed", "offline_failed", "offline_canceled"].includes(data.phase)) {
      try {
        const { data: destinations } = await context.supabase
          .from("alert_destinations")
          .select("id, integration_key, slack_webhook_url, email_to, enabled, category")
          .eq("enabled", true)
          .eq("category", "offline_download");
        const payload = {
          event: data.phase,
          correlation_id: data.correlationId,
          user_email: email,
          format: data.format,
          status,
          rows: data.rowCount ?? null,
          sha256: data.shaHash ?? null,
          filters: data.filters,
          admin_url: `/admin/offline-downloads?correlation_id=${encodeURIComponent(data.correlationId)}`,
          at: new Date().toISOString(),
        };
        await Promise.all(
          (destinations ?? []).map(async (d: any) => {
            if (!d.slack_webhook_url) return;
            try {
              await fetch(d.slack_webhook_url, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  text: `Download offline ${data.phase} — ${data.correlationId}`,
                  attachments: [{ color: data.phase === "offline_failed" ? "danger" : "good", text: JSON.stringify(payload, null, 2) }],
                }),
              });
            } catch { /* silent */ }
          }),
        );
      } catch { /* silent */ }
    }

    return { id: (row as any).id as string };
  });

/** Lista eventos agrupados por correlation_id. */
export const listOfflineDownloads = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) =>
    z.object({
      correlationId: z.string().optional(),
      phase: PhaseEnum.optional(),
      format: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      userEmail: z.string().optional(),
      limit: z.number().int().min(1).max(500).default(100),
    }).parse(input ?? {}),
  )
  .handler(async ({ data, context }) => {
    // Admin vê tudo; usuário comum só o próprio.
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    let q = context.supabase
      .from("export_audit_log")
      .select("*")
      .not("phase", "is", null)
      .order("started_at", { ascending: false })
      .limit(data.limit);
    if (!isAdmin) q = q.eq("user_id", context.userId);
    if (data.correlationId) q = q.eq("correlation_id", data.correlationId);
    if (data.phase) q = q.eq("phase", data.phase);
    if (data.format && data.format !== "xlsx") q = q.eq("format", data.format);
    if (data.from) q = q.gte("started_at", new Date(`${data.from}T00:00:00`).toISOString());
    if (data.to) q = q.lte("started_at", new Date(`${data.to}T23:59:59.999`).toISOString());
    if (data.userEmail) q = q.ilike("actor_email", `%${data.userEmail}%`);

    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);

    // Agrupa por correlation_id
    const groups = new Map<string, any[]>();
    for (const r of rows ?? []) {
      const k = (r as any).correlation_id ?? "(sem-id)";
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k)!.push(r);
    }
    return {
      groups: Array.from(groups.entries()).map(([correlationId, events]) => {
        const last = events[0];
        const first = events[events.length - 1];
        return {
          correlationId,
          latestPhase: (last as any).phase,
          latestStatus: (last as any).status,
          startedAt: (first as any).started_at,
          latestAt: (last as any).started_at,
          format: (last as any).filters?.__real_format ?? (last as any).format,
          actorEmail: (last as any).actor_email,
          eventCount: events.length,
          rowCount: (last as any).row_count,
          events,
        };
      }),
      total: rows?.length ?? 0,
    };
  });

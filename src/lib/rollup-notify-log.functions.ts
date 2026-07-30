/**
 * MÓDULO INDEPENDENTE — Histórico de envios do rollup (server functions).
 * Somente leitura + reenvio pontual; lê apenas `rollup_notifications`.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import type { NotifySendRow } from "@/lib/rollup-notify-log";

/* eslint-disable @typescript-eslint/no-explicit-any */

const COLUMNS =
  "id,alert_id,kind,channel,status,detail,requeue_link,error,payload,target,duration_ms,created_at";

export const listNotifySends = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        limit: z.number().int().min(1).max(500).default(200),
        channel: z.string().max(30).optional(),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: NotifySendRow[]; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    let q = (context.supabase as any)
      .from("rollup_notifications")
      .select(COLUMNS)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.channel && data.channel !== "all") q = q.eq("channel", data.channel);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    const mapped: NotifySendRow[] = (rows ?? []).map((r: any) => ({
      ...r,
      payload: r.payload === null || r.payload === undefined ? null : JSON.stringify(r.payload),
    }));
    return { rows: mapped, error: null };
  });

/** Reenvia um envio que falhou, reaproveitando o payload registrado. */
export const resendNotifySend = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;

    const { data: row, error } = await supabase
      .from("rollup_notifications")
      .select(COLUMNS)
      .eq("id", data.id)
      .maybeSingle();
    if (error || !row) return { ok: false, error: error?.message ?? "envio não encontrado" };

    const { data: settings } = await supabase
      .from("rollup_notify_settings")
      .select("slack_webhook_url,webhook_url,internal_enabled")
      .limit(1)
      .maybeSingle();

    const started = Date.now();
    let sendError: string | null = null;
    let target: string | null = row.target ?? null;

    try {
      if (row.channel === "slack" && settings?.slack_webhook_url) {
        target = settings.slack_webhook_url;
        const res = await fetch(settings.slack_webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text: row.detail ?? "Reenvio de aviso do rollup" }),
        });
        sendError = res.ok ? null : `HTTP ${res.status}`;
      } else if (row.channel === "webhook" && settings?.webhook_url) {
        target = settings.webhook_url;
        const res = await fetch(settings.webhook_url, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(row.payload ?? { detail: row.detail }),
        });
        sendError = res.ok ? null : `HTTP ${res.status}`;
      } else if (row.channel === "internal") {
        target = "app_notification_queue";
        const { error: insErr } = await supabase.from("app_notification_queue").insert({
          kind: "campaign_rollup_alert",
          status: "pending",
          payload: (row.payload ?? { detail: row.detail }) as any,
        });
        sendError = insErr?.message ?? null;
      } else {
        sendError = "canal não configurado";
      }
    } catch (e) {
      sendError = e instanceof Error ? e.message : "falha de rede";
    }

    await supabase.from("rollup_notifications").insert({
      alert_id: row.alert_id,
      kind: row.kind,
      channel: row.channel,
      status: sendError ? "failed" : "sent",
      detail: row.detail,
      requeue_link: row.requeue_link,
      error: sendError,
      payload: row.payload,
      target,
      duration_ms: Date.now() - started,
    });

    return { ok: !sendError, error: sendError };
  });

/**
 * MÓDULO INDEPENDENTE — Notificações do rollup (server functions).
 * Configuração, envio de teste e disparo automático (Slack, webhook e
 * notificação interna) com cooldown e link de reenfileiramento.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { z } from "zod";
import {
  DEFAULT_ROLLUP_NOTIFY_SETTINGS,
  buildRollupNotifyPayload,
  buildRollupNotifyText,
  requeueLink,
  shouldNotify,
  type RollupNotifyInput,
  type RollupNotifySettings,
} from "@/lib/rollup-notify";

/* eslint-disable @typescript-eslint/no-explicit-any */

export type RollupNotificationRow = {
  id: string;
  alert_id: string | null;
  kind: string;
  channel: string;
  status: string;
  detail: string | null;
  requeue_link: string | null;
  error: string | null;
  created_at: string;
};

const SETTINGS_COLUMNS =
  "enabled,slack_webhook_url,webhook_url,internal_enabled,cooldown_minutes,admin_base_url,max_retries,base_backoff_seconds";
const LOG_COLUMNS = "id,alert_id,kind,channel,status,detail,requeue_link,error,created_at";

async function loadSettings(supabase: any): Promise<RollupNotifySettings> {
  const { data } = await supabase.from("rollup_notify_settings").select(SETTINGS_COLUMNS).limit(1).maybeSingle();
  return (data as RollupNotifySettings | null) ?? DEFAULT_ROLLUP_NOTIFY_SETTINGS;
}

async function postJson(url: string, body: unknown): Promise<string | null> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return res.ok ? null : `HTTP ${res.status}`;
  } catch (e) {
    return e instanceof Error ? e.message : "falha de rede";
  }
}

async function dispatch(
  supabase: any,
  settings: RollupNotifySettings,
  input: RollupNotifyInput,
): Promise<{ sent: number; failed: number }> {
  const link = requeueLink(settings.admin_base_url, input.alertId);
  const text = buildRollupNotifyText(input, link);
  const payload = buildRollupNotifyPayload(input, link);
  let sent = 0;
  let failed = 0;

  const record = async (channel: string, error: string | null) => {
    if (error) failed += 1;
    else sent += 1;
    await supabase.from("rollup_notifications").insert({
      alert_id: input.alertId,
      kind: input.kind,
      channel,
      status: error ? "failed" : "sent",
      detail: input.detail,
      requeue_link: link,
      error,
    });
  };

  if (settings.slack_webhook_url) {
    await record("slack", await postJson(settings.slack_webhook_url, { text }));
  }
  if (settings.webhook_url) {
    await record("webhook", await postJson(settings.webhook_url, payload));
  }
  if (settings.internal_enabled) {
    const { error } = await supabase.from("app_notification_queue").insert({
      kind: "campaign_rollup_alert",
      status: "pending",
      payload: payload as any,
    });
    await record("internal", error?.message ?? null);
  }

  return { sent, failed };
}

export const getRollupNotifySettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({
      context,
    }): Promise<{ settings: RollupNotifySettings; log: RollupNotificationRow[]; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;
      const settings = await loadSettings(supabase);
      const { data: log, error } = await supabase
        .from("rollup_notifications")
        .select(LOG_COLUMNS)
        .order("created_at", { ascending: false })
        .limit(50);
      return {
        settings,
        log: (log ?? []) as RollupNotificationRow[],
        error: error?.message ?? null,
      };
    },
  );

export const saveRollupNotifySettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        enabled: z.boolean(),
        slack_webhook_url: z.string().url().max(500).nullable(),
        webhook_url: z.string().url().max(500).nullable(),
        internal_enabled: z.boolean(),
        cooldown_minutes: z.number().int().min(0).max(1440),
        admin_base_url: z.string().max(300).nullable(),
        max_retries: z.number().int().min(0).max(10),
        base_backoff_seconds: z.number().int().min(5).max(3600),
      })
      .parse(d),
  )
  .handler(async ({ data, context }): Promise<{ ok: boolean; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;
    const { data: existing } = await supabase.from("rollup_notify_settings").select("id").limit(1).maybeSingle();
    const patch = { ...data, updated_at: new Date().toISOString(), updated_by: context.userId };
    const { error } = existing
      ? await supabase.from("rollup_notify_settings").update(patch).eq("id", existing.id)
      : await supabase.from("rollup_notify_settings").insert(patch);
    return { ok: !error, error: error?.message ?? null };
  });

/** Envia um aviso de teste imediato por todos os canais configurados. */
export const sendRollupNotifyTest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ sent: number; failed: number; error: string | null }> => {
    await assertAdmin(context.supabase as any, context.userId);
    const supabase = context.supabase as any;
    const settings = await loadSettings(supabase);
    const res = await dispatch(supabase, settings, {
      kind: "failure",
      detail: "Teste manual de notificação do rollup diário.",
      delayHours: 0,
      lastSuccessAt: new Date().toISOString(),
      alertId: null,
    });
    return { ...res, error: null };
  });

/**
 * Dispara notificações para os alertas abertos e ainda não notificados,
 * respeitando o cooldown configurado.
 */
export const notifyOpenRollupAlerts = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(
    async ({ context }): Promise<{ notified: number; skipped: number; failed: number; error: string | null }> => {
      await assertAdmin(context.supabase as any, context.userId);
      const supabase = context.supabase as any;
      const settings = await loadSettings(supabase);
      if (!settings.enabled) return { notified: 0, skipped: 0, failed: 0, error: null };

      const { data: alerts, error } = await supabase
        .from("campaign_rollup_alerts")
        .select("id,kind,detail,delay_hours,last_success_at,notified_at")
        .is("resolved_at", null)
        .order("created_at", { ascending: false })
        .limit(20);
      if (error) return { notified: 0, skipped: 0, failed: 0, error: error.message };

      let notified = 0;
      let skipped = 0;
      let failed = 0;

      for (const a of alerts ?? []) {
        if (!shouldNotify(a.notified_at ?? null, settings)) {
          skipped += 1;
          continue;
        }
        const res = await dispatch(supabase, settings, {
          kind: a.kind === "failure" ? "failure" : "delay",
          detail: a.detail ?? null,
          delayHours: a.delay_hours === null ? null : Number(a.delay_hours),
          lastSuccessAt: a.last_success_at ?? null,
          alertId: a.id as string,
        });
        failed += res.failed;
        if (res.sent > 0) {
          notified += 1;
          await supabase
            .from("campaign_rollup_alerts")
            .update({ notified_at: new Date().toISOString() })
            .eq("id", a.id);
        }
      }

      return { notified, skipped, failed, error: null };
    },
  );

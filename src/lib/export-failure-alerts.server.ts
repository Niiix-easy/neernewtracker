/**
 * Varredura periódica que dispara os alertas automáticos de falha de
 * exportação (truncamento excessivo, rate limiting elevado, falhas de
 * streaming e canais de alerta degradados).
 *
 * Perfis vêm de `user_roles` + `export_privileges`; canais de
 * `alert_delivery_attempts`. Cada alerta gerado é persistido em
 * `export_failure_alerts` (histórico + cooldown) e entregue pelos canais
 * configurados com retry/backoff via `dispatchQueueAlert`.
 */
import {
  DEFAULT_EXPORT_ALERT_THRESHOLDS,
  evaluateExportFailureAlerts,
  alertTimelineLinks,
  exportAlertDeepLink,
  type ChannelSample,
  type CheckpointSample,
  type DownloadSample,
  type ExportAlertThresholds,
  type ExportFailureAlert,
  type ExportProfile,
} from "@/lib/export-failure-alerts";
import { dispatchQueueAlert } from "@/lib/queue-alert-dispatch.server";

type AdminClient = { from: (t: string) => any };

export async function loadExportAlertThresholds(
  supabaseAdmin: AdminClient,
): Promise<ExportAlertThresholds> {
  const { data } = await supabaseAdmin
    .from("export_alert_thresholds")
    .select("*")
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!data) return DEFAULT_EXPORT_ALERT_THRESHOLDS;
  return {
    truncatedPct: Number(data.truncated_pct ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.truncatedPct),
    rateLimitedPct: Number(data.rate_limited_pct ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.rateLimitedPct),
    streamingFailures: Number(
      data.streaming_failures ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.streamingFailures,
    ),
    windowMinutes: Number(data.window_minutes ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.windowMinutes),
    minVolume: Number(data.min_volume ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.minVolume),
    cooldownMinutes: Number(
      data.cooldown_minutes ?? DEFAULT_EXPORT_ALERT_THRESHOLDS.cooldownMinutes,
    ),
    enabled: data.enabled !== false,
  };
}

/** Resolve o perfil de exportação de cada ator observado na janela. */
export async function resolveProfiles(
  supabaseAdmin: AdminClient,
  userIds: string[],
): Promise<Record<string, ExportProfile>> {
  const out: Record<string, ExportProfile> = {};
  const ids = [...new Set(userIds)].filter(Boolean);
  if (ids.length === 0) return out;

  const { data: roles } = await supabaseAdmin
    .from("user_roles")
    .select("user_id, role")
    .in("user_id", ids);
  const { data: privs } = await supabaseAdmin
    .from("export_privileges")
    .select("user_id, can_export")
    .in("user_id", ids);

  const admins = new Set(
    (roles ?? []).filter((r: any) => r.role === "admin").map((r: any) => r.user_id),
  );
  const privileged = new Set(
    (privs ?? []).filter((p: any) => p.can_export).map((p: any) => p.user_id),
  );
  for (const id of ids) {
    out[id] = admins.has(id) ? "admin" : privileged.has(id) ? "privilege" : "none";
  }
  return out;
}

export async function runExportFailureAlertScan(
  supabaseAdmin: AdminClient,
  baseUrl: string,
): Promise<{
  evaluated: number;
  alerts: Array<ExportFailureAlert & { dispatched: string[]; deadLettered: string[] }>;
  thresholds: ExportAlertThresholds;
}> {
  const thresholds = await loadExportAlertThresholds(supabaseAdmin);
  const since = new Date(Date.now() - thresholds.windowMinutes * 60_000).toISOString();

  const [{ data: downloads }, { data: checkpoints }, { data: channels }, { data: previous }] =
    await Promise.all([
      supabaseAdmin
        .from("trail_export_downloads")
        .select("actor_user_id, status, truncated, created_at, correlation_id")
        .gte("created_at", since)
        .limit(5000),
      supabaseAdmin
        .from("export_checkpoints")
        .select("user_id, status, last_error, export_key, updated_at")
        .gte("updated_at", since)
        .limit(2000),
      supabaseAdmin
        .from("alert_delivery_attempts")
        .select("channel, status, metric, correlation_id")
        .gte("created_at", since)
        .limit(5000),
      supabaseAdmin
        .from("export_failure_alerts")
        .select("metric, profile, channel, created_at")
        .order("created_at", { ascending: false })
        .limit(200),
    ]);

  const downloadRows = (downloads ?? []) as DownloadSample[];
  const checkpointRows = (checkpoints ?? []) as CheckpointSample[];
  const channelRows = (channels ?? []) as ChannelSample[];

  const profileOf = await resolveProfiles(supabaseAdmin, [
    ...downloadRows.map((d) => d.actor_user_id),
    ...checkpointRows.map((c) => c.user_id),
  ]);

  const lastAlertAt: Record<string, string> = {};
  for (const row of (previous ?? []) as any[]) {
    const key = `${row.metric}:${row.channel ?? row.profile ?? "global"}`;
    if (!lastAlertAt[key]) lastAlertAt[key] = row.created_at;
  }

  const alerts = evaluateExportFailureAlerts({
    thresholds,
    downloads: downloadRows,
    checkpoints: checkpointRows,
    channels: channelRows,
    profileOf,
    lastAlertAt,
  });

  const results: Array<ExportFailureAlert & { dispatched: string[]; deadLettered: string[] }> = [];
  for (const alert of alerts) {
    const correlationId = `export-alert-${alert.dedupeKey}-${Date.now()}`;
    const links = alertTimelineLinks(alert);
    const bodyWithLinks =
      alert.body +
      "\n\nCorrelações na linha do tempo:\n" +
      links
        .map((l) => `• ${l.correlationId ?? "(todas do canal)"}: ${baseUrl}${l.href}`)
        .join("\n");
    const dispatch = await dispatchQueueAlert(supabaseAdmin as never, {
      metric: alert.metric,
      severity: alert.severity,
      subject: alert.subject,
      body: bodyWithLinks,
      correlationId,
      deepLink: exportAlertDeepLink(alert),
      baseUrl,
    });

    await supabaseAdmin.from("export_failure_alerts").insert({
      metric: alert.metric,
      scope: alert.scope,
      profile: alert.profile,
      channel: alert.channel,
      severity: alert.severity,
      observed: alert.observed,
      threshold: alert.threshold,
      sample_size: alert.sampleSize,
      window_minutes: thresholds.windowMinutes,
      correlation_id: correlationId,
      dispatched: dispatch.dispatched.length > 0,
      details: {
        body: alert.body,
        dedupeKey: alert.dedupeKey,
        dispatched: dispatch.dispatched,
        deadLettered: dispatch.deadLettered,
        skipped: dispatch.skipped,
        deepLink: exportAlertDeepLink(alert),
        correlationIds: alert.correlationIds,
        timelineLinks: links,
      },
    });

    results.push({ ...alert, dispatched: dispatch.dispatched, deadLettered: dispatch.deadLettered });
  }

  return { evaluated: downloadRows.length + checkpointRows.length, alerts: results, thresholds };
}

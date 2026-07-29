/**
 * Notificações automáticas do término de um download assinado de export.
 *
 * Dispara em três desfechos: sucesso, cancelamento e falha (truncamento ou
 * erro de streaming). Sempre grava a notificação interna (fila
 * `app_notification_queue`, entregue no sino do app) e, quando há destino
 * configurado, envia também o webhook/Slack com retry e dead-letter.
 */
import { deliverWithRetry, QUEUE_ALERT_INTEGRATION_KEY } from "@/lib/queue-alert-dispatch.server";

type AdminClient = { from: (t: string) => any };

export type ExportDownloadOutcome = "completed" | "partial" | "failed" | "canceled";

export type ExportDownloadNotice = {
  outcome: ExportDownloadOutcome;
  userId: string;
  actorEmail: string | null;
  exportKey: string;
  jti: string;
  format: string;
  correlationIds: string[];
  interruptedCorrelationIds: string[];
  rowsIncluded: number;
  rowsByCorrelation: Record<string, number>;
  bytes: number;
  sha256: string | null;
  etag: string | null;
  reason: string | null;
  baseUrl?: string;
};

const TITLE: Record<ExportDownloadOutcome, string> = {
  completed: "Export assinado concluído",
  partial: "Export assinado truncado",
  failed: "Export assinado falhou",
  canceled: "Export assinado cancelado",
};

const SEVERITY = {
  completed: "info",
  partial: "warn",
  failed: "error",
  canceled: "warn",
} as const;

/** Texto único usado na notificação interna e no webhook. */
export function buildExportNoticeBody(n: ExportDownloadNotice): string {
  const lines = [
    `${TITLE[n.outcome]} (${n.format.toUpperCase()})`,
    `Correlations: ${n.correlationIds.length} • linhas incluídas: ${n.rowsIncluded} • ${Math.round(n.bytes / 1024)} KB`,
  ];
  if (n.interruptedCorrelationIds.length) {
    lines.push(`Interrompidos: ${n.interruptedCorrelationIds.slice(0, 10).join(", ")}`);
  }
  const detail = Object.entries(n.rowsByCorrelation)
    .slice(0, 10)
    .map(([cid, rows]) => `${cid}: ${rows}`)
    .join(" | ");
  if (detail) lines.push(`Linhas por correlação — ${detail}`);
  if (n.sha256) lines.push(`SHA-256: ${n.sha256}`);
  if (n.etag) lines.push(`ETag: ${n.etag}`);
  if (n.reason) lines.push(`Motivo: ${n.reason}`);
  lines.push(`Export key: ${n.exportKey} • jti: ${n.jti}`);
  return lines.join("\n");
}

/** Notifica o término do download (interna + webhook). Nunca lança. */
export async function notifyExportDownloadOutcome(
  supabaseAdmin: AdminClient,
  n: ExportDownloadNotice,
): Promise<{ internal: boolean; external: boolean }> {
  const body = buildExportNoticeBody(n);
  const correlationId = `export:${n.exportKey}:${n.jti}:${n.outcome}`;
  let internal = false;
  let external = false;

  try {
    const { error } = await supabaseAdmin.from("app_notification_queue").insert({
      user_id: n.userId,
      kind: `export_download_${n.outcome}`,
      subject: TITLE[n.outcome],
      body,
      correlation_id: correlationId,
      payload: {
        exportKey: n.exportKey,
        jti: n.jti,
        format: n.format,
        outcome: n.outcome,
        rowsIncluded: n.rowsIncluded,
        rowsByCorrelation: n.rowsByCorrelation,
        interrupted: n.interruptedCorrelationIds,
        sha256: n.sha256,
        etag: n.etag,
        reason: n.reason,
      },
    });
    internal = !error;
  } catch {
    internal = false;
  }

  try {
    const { data: dest } = await supabaseAdmin
      .from("alert_destinations")
      .select("enabled, slack_webhook_url")
      .eq("integration_key", QUEUE_ALERT_INTEGRATION_KEY)
      .maybeSingle();
    if (dest?.enabled && dest.slack_webhook_url) {
      const result = await deliverWithRetry(supabaseAdmin as never, {
        channel: "webhook",
        metric: `export_download_${n.outcome}`,
        correlationId,
        payload: { text: body, outcome: n.outcome, exportKey: n.exportKey, sha256: n.sha256 },
        send: async () => {
          const r = await fetch(dest.slack_webhook_url as string, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ text: `[${SEVERITY[n.outcome]}] ${body}` }),
          });
          return { ok: r.ok, status: r.status, error: r.ok ? null : "http_error" };
        },
      });
      external = result.delivered;
    }
  } catch {
    external = false;
  }

  return { internal, external };
}

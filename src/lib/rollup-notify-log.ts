/**
 * MÓDULO INDEPENDENTE — Histórico de envios (e-mail interno/Slack/webhook)
 * do rollup. Lógica pura de filtro, resumo e formatação do payload.
 */

export type NotifySendRow = {
  id: string;
  alert_id: string | null;
  kind: string;
  channel: string;
  status: string;
  detail: string | null;
  requeue_link: string | null;
  error: string | null;
  /** Conteúdo enviado, serializado em JSON para trafegar com segurança. */
  payload: string | null;
  target: string | null;
  duration_ms: number | null;
  created_at: string;
};

export type NotifyLogFilters = {
  channel?: string;
  status?: string;
  kind?: string;
  from?: string;
  to?: string;
  search?: string;
};

export const NOTIFY_CHANNELS = ["slack", "webhook", "internal"] as const;

export function channelLabel(channel: string): string {
  switch (channel) {
    case "slack":
      return "Slack";
    case "webhook":
      return "Webhook";
    case "internal":
      return "Notificação interna";
    default:
      return channel;
  }
}

export function filterNotifySends(rows: NotifySendRow[], f: NotifyLogFilters = {}): NotifySendRow[] {
  const fromTs = f.from ? Date.parse(`${f.from}T00:00:00Z`) : null;
  const toTs = f.to ? Date.parse(`${f.to}T23:59:59Z`) : null;
  const term = f.search?.trim().toLowerCase() ?? "";

  return rows.filter((r) => {
    const ts = Date.parse(r.created_at);
    if (fromTs !== null && ts < fromTs) return false;
    if (toTs !== null && ts > toTs) return false;
    if (f.channel && f.channel !== "all" && r.channel !== f.channel) return false;
    if (f.status && f.status !== "all" && r.status !== f.status) return false;
    if (f.kind && f.kind !== "all" && r.kind !== f.kind) return false;
    if (term) {
      const hay = [r.detail, r.error, r.requeue_link, r.target, r.alert_id, r.payload ?? ""]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      if (!hay.includes(term)) return false;
    }
    return true;
  });
}

export type NotifyLogSummary = {
  total: number;
  sent: number;
  failed: number;
  successRatePct: number;
  byChannel: Record<string, { sent: number; failed: number }>;
  lastSentAt: string | null;
  lastFailureAt: string | null;
};

export function summarizeNotifySends(rows: NotifySendRow[]): NotifyLogSummary {
  const byChannel: NotifyLogSummary["byChannel"] = {};
  let sent = 0;
  let failed = 0;
  let lastSentAt: string | null = null;
  let lastFailureAt: string | null = null;

  for (const r of rows) {
    const bucket = (byChannel[r.channel] ??= { sent: 0, failed: 0 });
    if (r.status === "sent") {
      sent += 1;
      bucket.sent += 1;
      if (!lastSentAt || Date.parse(r.created_at) > Date.parse(lastSentAt)) lastSentAt = r.created_at;
    } else {
      failed += 1;
      bucket.failed += 1;
      if (!lastFailureAt || Date.parse(r.created_at) > Date.parse(lastFailureAt)) lastFailureAt = r.created_at;
    }
  }

  const total = rows.length;
  return {
    total,
    sent,
    failed,
    successRatePct: total ? Math.round((sent / total) * 10000) / 100 : 0,
    byChannel,
    lastSentAt,
    lastFailureAt,
  };
}

export function prettyPayload(payload: unknown): string {
  if (payload === null || payload === undefined) return "—";
  if (typeof payload === "string") {
    try {
      return JSON.stringify(JSON.parse(payload), null, 2);
    } catch {
      return payload;
    }
  }
  try {
    return JSON.stringify(payload, null, 2);
  } catch {
    return String(payload);
  }
}

export function notifySendsToCsv(rows: NotifySendRow[]): string {
  const head = ["created_at", "channel", "kind", "status", "target", "duration_ms", "detail", "error", "alert_id"];
  const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
  const lines = rows.map((r) =>
    [r.created_at, r.channel, r.kind, r.status, r.target, r.duration_ms, r.detail, r.error, r.alert_id]
      .map(esc)
      .join(","),
  );
  return [head.join(","), ...lines].join("\n");
}

/** Colunas usadas na exportação assíncrona (CSV/JSON) do histórico de envios. */
export const notifyExportColumns = [
  { key: "created_at", label: "Quando", value: (r: NotifySendRow) => r.created_at },
  { key: "channel", label: "Canal", value: (r: NotifySendRow) => channelLabel(r.channel) },
  { key: "kind", label: "Tipo", value: (r: NotifySendRow) => r.kind },
  { key: "status", label: "Status", value: (r: NotifySendRow) => r.status },
  { key: "target", label: "Destino", value: (r: NotifySendRow) => r.target },
  { key: "detail", label: "Detalhe", value: (r: NotifySendRow) => r.detail },
  { key: "duration_ms", label: "Duração (ms)", value: (r: NotifySendRow) => r.duration_ms },
  { key: "error", label: "Erro", value: (r: NotifySendRow) => r.error },
  { key: "payload", label: "Conteúdo", value: (r: NotifySendRow) => r.payload },
];

/**
 * MÓDULO INDEPENDENTE — Payloads de notificação (Slack / webhook / interno)
 * para o fim de um scan com novos findings restantes e para aceites manuais.
 * Puro: monta o corpo; o envio fica nas server functions.
 */

export type ScanNotifyKind = "scan_completed" | "finding_accepted" | "finding_unaccepted";

export type ScanNotifyInput = {
  kind: ScanNotifyKind;
  correlationId: string;
  source?: string;
  remaining?: number;
  total?: number;
  newFindings?: Array<{ internal_id: string; severity: string }>;
  internalIds?: string[];
  actor?: string | null;
  rationale?: string | null;
  appUrl?: string;
};

const ROUTE = "/admin/security-exceptions";

export function deepLink(appUrl?: string): string {
  const base = (appUrl ?? "").replace(/\/+$/, "");
  return base ? `${base}${ROUTE}` : ROUTE;
}

export type NotifyMessage = {
  subject: string;
  text: string;
  severity: "info" | "warn" | "error";
  shouldSend: boolean;
};

/** Regra: só alerta scan quando existirem achados NOVOS restantes. */
export function buildScanNotifyMessage(input: ScanNotifyInput): NotifyMessage {
  const link = deepLink(input.appUrl);

  if (input.kind === "scan_completed") {
    const news = input.newFindings ?? [];
    const worst = news.some((f) => f.severity === "error" || f.severity === "critical")
      ? "error"
      : news.length
        ? "warn"
        : "info";
    const lines = [
      `Scan de segurança concluído (${input.source ?? "manual"}).`,
      `Achados restantes: ${input.remaining ?? 0} de ${input.total ?? 0}.`,
      news.length
        ? `Novos achados: ${news.map((f) => `${f.internal_id} [${f.severity}]`).join(", ")}`
        : "Nenhum achado novo em relação à linha de base.",
      `Correlation: ${input.correlationId}`,
      `Abrir: ${link}`,
    ];
    return {
      subject: news.length
        ? `[Segurança] ${news.length} novo(s) achado(s) restante(s)`
        : "[Segurança] Scan concluído sem achados novos",
      text: lines.join("\n"),
      severity: worst,
      shouldSend: news.length > 0,
    };
  }

  const ids = input.internalIds ?? [];
  const accepted = input.kind === "finding_accepted";
  return {
    subject: accepted
      ? `[Segurança] ${ids.length} achado(s) marcado(s) como intencional`
      : `[Segurança] ${ids.length} aceite(s) revogado(s)`,
    text: [
      accepted
        ? `Marcado(s) como intencional/aceito por ${input.actor ?? "admin"}:`
        : `Aceite revogado por ${input.actor ?? "admin"}:`,
      ids.join(", ") || "(nenhum)",
      input.rationale ? `Justificativa: ${input.rationale}` : "",
      `Correlation: ${input.correlationId}`,
      `Abrir: ${link}`,
    ]
      .filter(Boolean)
      .join("\n"),
    severity: accepted ? "warn" : "info",
    shouldSend: ids.length > 0,
  };
}

/** Corpo no formato Slack (blocks simples, compatível com Incoming Webhook). */
export function buildSlackPayload(msg: NotifyMessage, link: string) {
  const emoji = msg.severity === "error" ? ":rotating_light:" : msg.severity === "warn" ? ":warning:" : ":shield:";
  return {
    text: `${emoji} ${msg.subject}`,
    blocks: [
      { type: "section", text: { type: "mrkdwn", text: `${emoji} *${msg.subject}*` } },
      { type: "section", text: { type: "mrkdwn", text: "```" + msg.text + "```" } },
      {
        type: "context",
        elements: [{ type: "mrkdwn", text: `<${link}|Abrir painel de segurança>` }],
      },
    ],
  };
}

/** Corpo genérico para webhook HTTP próprio. */
export function buildWebhookPayload(input: ScanNotifyInput, msg: NotifyMessage) {
  return {
    event: input.kind,
    severity: msg.severity,
    subject: msg.subject,
    message: msg.text,
    correlation_id: input.correlationId,
    source: input.source ?? "manual",
    remaining: input.remaining ?? null,
    total: input.total ?? null,
    internal_ids: input.internalIds ?? (input.newFindings ?? []).map((f) => f.internal_id),
    link: deepLink(input.appUrl),
    sent_at: new Date().toISOString(),
  };
}

/** Compara com a linha de base e devolve apenas os achados realmente novos. */
export function selectNewFindings(
  current: Array<{ internal_id: string; severity: string; accepted?: boolean }>,
  baselineIds: string[],
): Array<{ internal_id: string; severity: string }> {
  const known = new Set(baselineIds.map((s) => s.toLowerCase()));
  return current
    .filter((f) => !f.accepted && !known.has(f.internal_id.toLowerCase()))
    .map((f) => ({ internal_id: f.internal_id, severity: f.severity }));
}

/**
 * Regras (puras, testáveis) dos alertas automáticos de falha de exportação.
 *
 * Três famílias de sinal são avaliadas por janela:
 * - `export_truncated_pct`   — percentual de downloads truncados por perfil.
 * - `export_rate_limited_pct`— percentual de bloqueios 429 por perfil.
 * - `export_streaming_failures` — checkpoints que terminaram em `failed`.
 * - `alert_channel_failures` — entregas de alerta que falharam por canal.
 *
 * O perfil vem da capability do ator (`admin`, `privilege`, `none`) e o canal
 * de `alert_delivery_attempts`, para que o alerta diga onde está o problema.
 * Cada alerta tem uma chave de deduplicação (`dedupeKey`) usada para aplicar
 * o cooldown e evitar spam quando a falha persiste.
 */

export type ExportProfile = "admin" | "privilege" | "none";

export type ExportAlertThresholds = {
  truncatedPct: number;
  rateLimitedPct: number;
  streamingFailures: number;
  windowMinutes: number;
  minVolume: number;
  cooldownMinutes: number;
  enabled: boolean;
};

export const DEFAULT_EXPORT_ALERT_THRESHOLDS: ExportAlertThresholds = {
  truncatedPct: 25,
  rateLimitedPct: 20,
  streamingFailures: 3,
  windowMinutes: 60,
  minVolume: 5,
  cooldownMinutes: 30,
  enabled: true,
};

export type DownloadSample = {
  actor_user_id: string;
  status: string;
  truncated: boolean;
  created_at: string;
  correlation_id?: string | null;
};

export type CheckpointSample = {
  user_id: string;
  status: string;
  last_error: string | null;
  export_key: string;
  updated_at: string;
};

export type ChannelSample = {
  channel: string;
  status: string;
  metric?: string | null;
  correlation_id?: string | null;
};

export type ExportFailureAlert = {
  metric:
    | "export_truncated_pct"
    | "export_rate_limited_pct"
    | "export_streaming_failures"
    | "alert_channel_failures";
  scope: "profile" | "channel";
  profile: ExportProfile | null;
  channel: string | null;
  severity: "warn" | "critical";
  observed: number;
  threshold: number;
  sampleSize: number;
  dedupeKey: string;
  subject: string;
  body: string;
  /** Amostra de correlações envolvidas, para abrir direto na timeline. */
  correlationIds: string[];
};

const pct = (part: number, total: number) => (total === 0 ? 0 : (part / total) * 100);
const round1 = (n: number) => Math.round(n * 10) / 10;

const PROFILE_LABEL: Record<ExportProfile, string> = {
  admin: "administradores",
  privilege: "perfis com privilégio",
  none: "perfis sem privilégio",
};

/** Severidade sobe para crítico quando o observado dobra o limite. */
function severityFor(observed: number, threshold: number): "warn" | "critical" {
  return threshold > 0 && observed >= threshold * 2 ? "critical" : "warn";
}

export function evaluateExportFailureAlerts(input: {
  thresholds: ExportAlertThresholds;
  downloads: DownloadSample[];
  checkpoints: CheckpointSample[];
  channels: ChannelSample[];
  /** userId -> perfil resolvido (admin / privilege / none). */
  profileOf: Record<string, ExportProfile>;
  /** dedupeKey -> ISO do último alerta já disparado. */
  lastAlertAt?: Record<string, string>;
  now?: Date;
}): ExportFailureAlert[] {
  const t = input.thresholds;
  if (!t.enabled) return [];
  const now = input.now ?? new Date();
  const out: ExportFailureAlert[] = [];

  const profileOf = (uid: string): ExportProfile => input.profileOf[uid] ?? "none";

  // ---- downloads por perfil -------------------------------------------
  const byProfile = new Map<
    ExportProfile,
    { total: number; truncated: number; rateLimited: number; truncIds: string[]; rlIds: string[] }
  >();
  for (const d of input.downloads) {
    const p = profileOf(d.actor_user_id);
    const acc = byProfile.get(p) ?? {
      total: 0, truncated: 0, rateLimited: 0, truncIds: [], rlIds: [],
    };
    acc.total += 1;
    if (d.truncated) {
      acc.truncated += 1;
      if (d.correlation_id && acc.truncIds.length < 8) acc.truncIds.push(d.correlation_id);
    }
    if (d.status === "rate_limited") {
      acc.rateLimited += 1;
      if (d.correlation_id && acc.rlIds.length < 8) acc.rlIds.push(d.correlation_id);
    }
    byProfile.set(p, acc);
  }

  for (const [profile, acc] of byProfile) {
    if (acc.total < t.minVolume) continue;

    const truncPct = round1(pct(acc.truncated, acc.total));
    if (truncPct > t.truncatedPct) {
      out.push({
        metric: "export_truncated_pct",
        scope: "profile",
        profile,
        channel: null,
        severity: severityFor(truncPct, t.truncatedPct),
        observed: truncPct,
        threshold: t.truncatedPct,
        sampleSize: acc.total,
        dedupeKey: `export_truncated_pct:${profile}`,
        subject: `Exports truncados acima do limite (${PROFILE_LABEL[profile]})`,
        correlationIds: [...new Set(acc.truncIds)],
        body: `${truncPct}% dos ${acc.total} downloads dos ${PROFILE_LABEL[profile]} foram truncados nos últimos ${t.windowMinutes} min (limite ${t.truncatedPct}%).`,
      });
    }

    const rlPct = round1(pct(acc.rateLimited, acc.total));
    if (rlPct > t.rateLimitedPct) {
      out.push({
        metric: "export_rate_limited_pct",
        scope: "profile",
        profile,
        channel: null,
        severity: severityFor(rlPct, t.rateLimitedPct),
        observed: rlPct,
        threshold: t.rateLimitedPct,
        sampleSize: acc.total,
        dedupeKey: `export_rate_limited_pct:${profile}`,
        subject: `Rate limiting elevado em exports (${PROFILE_LABEL[profile]})`,
        correlationIds: [...new Set(acc.rlIds)],
        body: `${rlPct}% dos ${acc.total} pedidos dos ${PROFILE_LABEL[profile]} foram bloqueados por rate limit nos últimos ${t.windowMinutes} min (limite ${t.rateLimitedPct}%).`,
      });
    }
  }

  // ---- falhas de streaming por perfil ----------------------------------
  const failuresByProfile = new Map<
    ExportProfile,
    { count: number; sample: string | null; keys: string[] }
  >();
  for (const c of input.checkpoints) {
    if (c.status !== "failed") continue;
    const p = profileOf(c.user_id);
    const acc = failuresByProfile.get(p) ?? { count: 0, sample: null, keys: [] };
    acc.count += 1;
    acc.sample = acc.sample ?? c.last_error;
    if (c.export_key && acc.keys.length < 8) acc.keys.push(c.export_key);
    failuresByProfile.set(p, acc);
  }
  for (const [profile, acc] of failuresByProfile) {
    if (acc.count < t.streamingFailures) continue;
    out.push({
      metric: "export_streaming_failures",
      scope: "profile",
      profile,
      channel: null,
      severity: severityFor(acc.count, t.streamingFailures),
      observed: acc.count,
      threshold: t.streamingFailures,
      sampleSize: acc.count,
      dedupeKey: `export_streaming_failures:${profile}`,
      subject: `Falhas de streaming em exports (${PROFILE_LABEL[profile]})`,
      correlationIds: [...new Set(acc.keys)],
      body: `${acc.count} downloads dos ${PROFILE_LABEL[profile]} terminaram com erro nos últimos ${t.windowMinutes} min (limite ${t.streamingFailures}).${acc.sample ? ` Último erro: ${acc.sample}` : ""}`,
    });
  }

  // ---- entregas de alerta por canal -------------------------------------
  const byChannel = new Map<string, { total: number; failed: number; ids: string[] }>();
  for (const c of input.channels) {
    const acc = byChannel.get(c.channel) ?? { total: 0, failed: 0, ids: [] };
    acc.total += 1;
    if (c.status === "dead_letter") {
      acc.failed += 1;
      if (c.correlation_id && acc.ids.length < 8) acc.ids.push(c.correlation_id);
    }
    byChannel.set(c.channel, acc);
  }
  for (const [channel, acc] of byChannel) {
    if (acc.total < t.minVolume || acc.failed === 0) continue;
    const failPct = round1(pct(acc.failed, acc.total));
    if (failPct <= t.truncatedPct) continue;
    out.push({
      metric: "alert_channel_failures",
      scope: "channel",
      profile: null,
      channel,
      severity: severityFor(failPct, t.truncatedPct),
      observed: failPct,
      threshold: t.truncatedPct,
      sampleSize: acc.total,
      dedupeKey: `alert_channel_failures:${channel}`,
      subject: `Canal de alerta com falhas recorrentes (${channel})`,
      correlationIds: [...new Set(acc.ids)],
      body: `${failPct}% das ${acc.total} entregas pelo canal ${channel} caíram na dead-letter nos últimos ${t.windowMinutes} min.`,
    });
  }

  // ---- cooldown ---------------------------------------------------------
  const cooldownMs = Math.max(0, t.cooldownMinutes) * 60_000;
  const last = input.lastAlertAt ?? {};
  return out.filter((a) => {
    const prev = last[a.dedupeKey];
    if (!prev || cooldownMs === 0) return true;
    const elapsed = now.getTime() - new Date(prev).getTime();
    return !Number.isFinite(elapsed) || elapsed >= cooldownMs;
  });
}

/** Link direto para o painel já filtrado pela métrica do alerta. */
export function exportAlertDeepLink(alert: ExportFailureAlert): string {
  const params = new URLSearchParams({ metric: alert.metric });
  if (alert.profile) params.set("profile", alert.profile);
  if (alert.channel) params.set("channel", alert.channel);
  return `/admin/export-metrics?${params.toString()}`;
}

/**
 * Links diretos para as correlações do alerta na linha do tempo de entrega,
 * já com canal e janela aplicados. Sem correlações, cai no filtro por canal.
 */
export function alertTimelineLinks(
  alert: Pick<ExportFailureAlert, "channel" | "correlationIds">,
  windowHours = 24,
): Array<{ correlationId: string | null; href: string }> {
  const base = (extra: Record<string, string>) =>
    `/admin/alert-delivery-timeline?${new URLSearchParams({
      windowHours: String(windowHours),
      ...(alert.channel ? { channel: alert.channel } : {}),
      ...extra,
    }).toString()}`;
  if (!alert.correlationIds?.length) return [{ correlationId: null, href: base({}) }];
  return alert.correlationIds.slice(0, 8).map((correlationId) => ({
    correlationId,
    href: base({ correlationId }),
  }));
}

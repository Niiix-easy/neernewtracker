/**
 * Alertas Slack para saúde dos exports.
 *
 * `checkExportHealthAndAlert` chama a função SQL `export_health_stats(_window_minutes)`
 * e, para cada formato que ultrapassa qualquer threshold configurado
 * (failure_pct, aborts, avg_latency, p95_latency), envia uma mensagem no
 * Slack com link para `/admin/export-monitor` filtrado pelo período.
 *
 * Pode ser disparada:
 *  - manualmente pelo admin (`triggerExportHealthCheck`);
 *  - por `pg_cron` chamando um server route público (não incluído aqui).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const DEFAULT_THRESHOLDS = {
  failurePct: 20, // % de erro/aborts/rate_limited numa janela
  aborts: 5, // aborts absolutos numa janela
  avgLatencyMs: 8000,
  p95LatencyMs: 15000,
};

const InputSchema = z.object({
  windowMinutes: z.number().int().min(1).max(1440).default(15),
  thresholds: z
    .object({
      failurePct: z.number().min(0).max(100).optional(),
      aborts: z.number().int().min(0).optional(),
      avgLatencyMs: z.number().int().min(0).optional(),
      p95LatencyMs: z.number().int().min(0).optional(),
    })
    .partial()
    .default({}),
  slackUrl: z.string().url().optional(),
  publicBaseUrl: z.string().url().optional(),
  dryRun: z.boolean().default(false),
});

type Stat = {
  format: string;
  total: number;
  successes: number;
  errors: number;
  aborts: number;
  rate_limited: number;
  partial: number;
  failure_pct: number | null;
  avg_latency_ms: number | null;
  p95_latency_ms: number | null;
};

function findBreaches(s: Stat, th: typeof DEFAULT_THRESHOLDS): string[] {
  const out: string[] = [];
  if ((s.failure_pct ?? 0) >= th.failurePct)
    out.push(`falhas ${s.failure_pct}% ≥ ${th.failurePct}%`);
  if (s.aborts >= th.aborts) out.push(`aborts ${s.aborts} ≥ ${th.aborts}`);
  if ((s.avg_latency_ms ?? 0) >= th.avgLatencyMs)
    out.push(`latência média ${s.avg_latency_ms}ms ≥ ${th.avgLatencyMs}ms`);
  if ((s.p95_latency_ms ?? 0) >= th.p95LatencyMs)
    out.push(`p95 ${s.p95_latency_ms}ms ≥ ${th.p95LatencyMs}ms`);
  return out;
}

function buildMonitorLink(base: string, fmt: string, windowMinutes: number): string {
  const to = new Date();
  const from = new Date(to.getTime() - windowMinutes * 60_000);
  const fmtDate = (d: Date) => d.toISOString().slice(0, 10);
  const u = new URL("/admin/export-monitor", base);
  u.searchParams.set("format", fmt);
  u.searchParams.set("from", fmtDate(from));
  u.searchParams.set("to", fmtDate(to));
  return u.toString();
}

async function postSlack(url: string, text: string, blocks: unknown[]): Promise<boolean> {
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text, blocks }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export const checkExportHealthAndAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => InputSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { data: isAdmin } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (!isAdmin) throw new Error("Forbidden: admin only");

    const th = { ...DEFAULT_THRESHOLDS, ...data.thresholds };
    const { data: rows, error } = await context.supabase.rpc("export_health_stats", {
      _window_minutes: data.windowMinutes,
    });
    if (error) throw new Error(error.message);

    const stats = (rows ?? []) as Stat[];
    const breached = stats
      .map((s) => ({ stat: s, breaches: findBreaches(s, th) }))
      .filter((x) => x.breaches.length > 0);

    if (breached.length === 0) {
      return { ok: true, sent: false, breaches: [], evaluated: stats.length };
    }

    const slackUrl =
      data.slackUrl ??
      process.env.EXPORT_ALERTS_SLACK_WEBHOOK_URL ??
      process.env.SECURITY_SLACK_WEBHOOK_URL;
    if (!slackUrl) {
      return {
        ok: false,
        sent: false,
        breaches: breached,
        evaluated: stats.length,
        detail: "Nenhum webhook Slack configurado (EXPORT_ALERTS_SLACK_WEBHOOK_URL/SECURITY_SLACK_WEBHOOK_URL).",
      };
    }

    const base = data.publicBaseUrl ?? process.env.PUBLIC_APP_URL ?? "https://nertracker.lovable.app";
    const lines = breached.map(({ stat, breaches }) => {
      const link = buildMonitorLink(base, stat.format, data.windowMinutes);
      return `• *${stat.format.toUpperCase()}* — ${breaches.join(", ")} · total ${stat.total} <${link}|abrir monitor>`;
    });
    const text = `Alerta de exports (${data.windowMinutes}min): ${breached.length} formato(s) fora do padrão`;
    const blocks = [
      { type: "header", text: { type: "plain_text", text: "🚨 Exports com degradação" } },
      { type: "section", text: { type: "mrkdwn", text: `Janela: últimos *${data.windowMinutes} min*.` } },
      { type: "section", text: { type: "mrkdwn", text: lines.join("\n") } },
      { type: "context", elements: [{ type: "mrkdwn", text: `Thresholds: falha≥${th.failurePct}% · aborts≥${th.aborts} · avg≥${th.avgLatencyMs}ms · p95≥${th.p95LatencyMs}ms` }] },
    ];

    const sent = data.dryRun ? false : await postSlack(slackUrl, text, blocks);
    return { ok: true, sent, breaches: breached, evaluated: stats.length };
  });

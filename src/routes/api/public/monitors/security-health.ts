/**
 * Endpoint de status/saúde dos módulos de segurança (scan + entregas de
 * notificação). Autenticado por header `x-monitor-secret` comparado contra
 * `MONITOR_SHARED_SECRET` ou `monitor_settings.monitor_shared_secret`.
 * Retorna 200 quando ok/degradado e 503 quando algum módulo está fora.
 */
import { createFileRoute } from "@tanstack/react-router";
import { timingSafeEqual } from "crypto";
import {
  buildHealthPayload,
  deliveryHealth,
  httpStatusFor,
  overallStatus,
  scanHealth,
} from "@/lib/security-health";
import { planAutoRetries } from "@/lib/security-notify-retry";
import type { DeliveryRow } from "@/lib/security-notify-deliveries";
import { normalizeStatus } from "@/lib/security-notify-deliveries";

/* eslint-disable @typescript-eslint/no-explicit-any */

function safeEq(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

async function authorize(request: Request): Promise<boolean> {
  const provided = request.headers.get("x-monitor-secret") ?? "";
  if (!provided) return false;
  const envSecret = process.env.MONITOR_SHARED_SECRET ?? "";
  let dbSecret = "";
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data } = await (supabaseAdmin as any)
      .from("monitor_settings")
      .select("monitor_shared_secret")
      .eq("id", 1)
      .maybeSingle();
    dbSecret = data?.monitor_shared_secret ?? "";
  } catch {
    dbSecret = "";
  }
  if (!envSecret && !dbSecret) return false;
  return Boolean((envSecret && safeEq(provided, envSecret)) || (dbSecret && safeEq(provided, dbSecret)));
}

export const Route = createFileRoute("/api/public/monitors/security-health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!(await authorize(request))) return new Response("Unauthorized", { status: 401 });

        const correlationId = `sec-health-${Date.now().toString(36)}`;
        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const sb = supabaseAdmin as any;

          const [{ data: runs }, { data: schedule }, { data: deliveries }] = await Promise.all([
            sb
              .from("security_scan_runs")
              .select("started_at,status,remaining_findings")
              .order("started_at", { ascending: false })
              .limit(1),
            sb.from("security_scan_schedule").select("enabled,frequency").limit(1).maybeSingle(),
            sb
              .from("security_notify_deliveries")
              .select("id,correlation_id,kind,channel,status,attempt,created_at")
              .order("created_at", { ascending: false })
              .limit(200),
          ]);

          const lastRun = (runs ?? [])[0] ?? null;
          const rows = (deliveries ?? []) as DeliveryRow[];
          const counts = { sent: 0, failed: 0, pending: 0, skipped: 0 };
          for (const r of rows) counts[normalizeStatus(r.status)] += 1;
          const plan = planAutoRetries(rows);

          const modules = [
            scanHealth({
              lastRunAt: lastRun?.started_at ?? null,
              lastRunStatus: lastRun?.status ?? null,
              remainingFindings: lastRun?.remaining_findings ?? null,
              scheduleEnabled: schedule?.enabled ?? null,
            }),
            deliveryHealth({
              total: rows.length,
              sent: counts.sent,
              failed: counts.failed,
              pending: counts.pending,
              exhausted: plan.filter((p) => p.exhausted).length,
              lastDeliveryAt: rows[0]?.created_at ?? null,
            }),
          ];

          const payload = buildHealthPayload(modules, correlationId);
          const status = overallStatus(modules);
          const httpStatus = httpStatusFor(status);

          // Alerta operacional automático quando o health responde 503.
          if (httpStatus === 503) {
            try {
              const { dispatchHealthDownAlert } = await import("@/lib/security-health-alert.server");
              await dispatchHealthDownAlert(sb, payload, correlationId);
            } catch (err) {
              console.error(`[security-health][${correlationId}] alert dispatch failed`, err);
            }
          }

          return Response.json(payload, { status: httpStatus });
        } catch (e) {
          console.error(`[security-health][${correlationId}]`, e);
          return Response.json(
            { status: "down", correlation_id: correlationId, error: "health check failed" },
            { status: 503 },
          );
        }
      },
    },
  },
});

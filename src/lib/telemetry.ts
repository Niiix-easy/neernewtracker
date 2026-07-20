/**
 * Helper client-side para emitir eventos de telemetria (SSE reconnect,
 * falha de backfill, etc.). Faz fire-and-forget e nunca lança.
 */
import { reportTelemetryEvent, type TelemetryEventInput } from "@/lib/telemetry.functions";

export function emitTelemetry(input: TelemetryEventInput): void {
  try {
    void reportTelemetryEvent({ data: input }).catch(() => undefined);
  } catch {
    /* noop */
  }
  // Marker para testes E2E interceptarem sem depender do provider externo.
  if (typeof window !== "undefined") {
    const w = window as unknown as { __nertrackerTelemetry?: TelemetryEventInput[] };
    if (!w.__nertrackerTelemetry) w.__nertrackerTelemetry = [];
    w.__nertrackerTelemetry.push({ ...input, context: { ...(input.context ?? {}), at: Date.now() } });
    if (w.__nertrackerTelemetry.length > 200) w.__nertrackerTelemetry.splice(0, w.__nertrackerTelemetry.length - 200);
  }
}

/**
 * Helper client-side para emitir eventos de telemetria (SSE reconnect,
 * falha de backfill, etc.). Faz fire-and-forget, nunca lança e mantém
 * um buffer curto em memória para inspeção pela UI e por testes E2E.
 */
import { reportTelemetryEvent, type TelemetryEventInput } from "@/lib/telemetry.functions";

type BufferEntry = TelemetryEventInput & { at: number };
type Listener = (entry: BufferEntry) => void;

const buffer: BufferEntry[] = [];
const listeners = new Set<Listener>();
const MAX_BUFFER = 200;

function push(entry: BufferEntry) {
  buffer.push(entry);
  if (buffer.length > MAX_BUFFER) buffer.splice(0, buffer.length - MAX_BUFFER);
  listeners.forEach((l) => { try { l(entry); } catch { /* noop */ } });
  if (typeof window !== "undefined") {
    const w = window as unknown as { __nertrackerTelemetry?: BufferEntry[] };
    w.__nertrackerTelemetry = buffer;
  }
}

export function emitTelemetry(input: TelemetryEventInput): void {
  const entry: BufferEntry = { ...input, context: { ...(input.context ?? {}) }, at: Date.now() };
  push(entry);
  try {
    void reportTelemetryEvent({ data: input }).catch(() => undefined);
  } catch {
    /* noop */
  }
}

export function getLastTelemetryEvent(): BufferEntry | null {
  return buffer.length ? buffer[buffer.length - 1] : null;
}

export function subscribeTelemetry(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

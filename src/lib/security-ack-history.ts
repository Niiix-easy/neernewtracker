/**
 * MÓDULO INDEPENDENTE — histórico de ACK dos alertas de health 503.
 * Puro: sem I/O. Converte linhas de `admin_sensitive_audit` (ação
 * `health_down_alert`) em entradas legíveis, com expiração calculada.
 */
export type AckAuditRow = {
  id?: string | null;
  actor_id?: string | null;
  actor_email?: string | null;
  details?: string | null;
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
};

export type AckHistoryEntry = {
  id: string;
  correlationId: string | null;
  actorId: string | null;
  actorEmail: string | null;
  ackedAt: string | null;
  until: string | null;
  minutes: number | null;
  signature: string | null;
  note: string | null;
  details: string | null;
  /** "ativo" enquanto `until` estiver no futuro; senão "expirado". */
  state: "ativo" | "expirado" | "desconhecido";
  remainingMinutes: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

export function buildAckHistory(rows: AckAuditRow[] | null | undefined, now: Date = new Date()): AckHistoryEntry[] {
  return (rows ?? []).map((row, index) => {
    const payload = asRecord(row.payload);
    const ack = asRecord(payload.ack);
    const ackedAt = str(ack.ackedAt) ?? row.created_at ?? null;
    const until = str(ack.until);
    const untilMs = until ? Date.parse(until) : NaN;
    const ackedMs = ackedAt ? Date.parse(ackedAt) : NaN;
    const minutes =
      Number.isFinite(untilMs) && Number.isFinite(ackedMs)
        ? Math.max(1, Math.round((untilMs - ackedMs) / 60_000))
        : null;
    const remaining = Number.isFinite(untilMs) ? Math.round((untilMs - now.getTime()) / 60_000) : 0;
    return {
      id: row.id ?? `ack-${index}`,
      correlationId: str(payload.correlation_id),
      actorId: row.actor_id ?? str(ack.actorId),
      actorEmail: row.actor_email ?? str(ack.actorEmail),
      ackedAt,
      until,
      minutes,
      signature: str(ack.signature),
      note: str(ack.note),
      details: row.details ?? null,
      state: !until ? "desconhecido" : remaining > 0 ? "ativo" : "expirado",
      remainingMinutes: Math.max(0, remaining),
    };
  });
}

export function filterAckHistory(
  entries: AckHistoryEntry[],
  filter: { search?: string | null; state?: "all" | "ativo" | "expirado" } = {},
): AckHistoryEntry[] {
  const search = (filter.search ?? "").trim().toLowerCase();
  const state = filter.state ?? "all";
  return entries.filter((e) => {
    if (state !== "all" && e.state !== state) return false;
    if (!search) return true;
    return [e.actorEmail, e.correlationId, e.signature, e.note, e.details]
      .filter(Boolean)
      .some((v) => String(v).toLowerCase().includes(search));
  });
}

export function summarizeAckHistory(entries: AckHistoryEntry[]): string {
  if (entries.length === 0) return "Nenhum ACK registrado ainda.";
  const active = entries.filter((e) => e.state === "ativo").length;
  return `${entries.length} ACK(s) — ${active} ativo(s), ${entries.length - active} expirado(s).`;
}

export function ackHistoryToCsv(entries: AckHistoryEntry[]): string {
  const cell = (v: unknown) => {
    const s = v === null || v === undefined ? "" : String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const head = [
    "acked_at",
    "until",
    "minutes",
    "state",
    "actor_email",
    "signature",
    "note",
    "correlation_id",
  ].join(",");
  const body = entries.map((e) =>
    [e.ackedAt, e.until, e.minutes, e.state, e.actorEmail, e.signature, e.note, e.correlationId]
      .map(cell)
      .join(","),
  );
  return `${[head, ...body].join("\n")}\n`;
}

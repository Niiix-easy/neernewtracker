/**
 * MÓDULO INDEPENDENTE — Deep link do card de alertas para a timeline.
 *
 * Gera o link que abre `/admin/alert-delivery-timeline` já filtrado pela
 * correlação e pelo motivo específicos do evento, com canal e janela.
 * Os nomes dos parâmetros são os mesmos lidos pela página da timeline.
 */
export type TimelineDeepLinkInput = {
  correlationId?: string | null;
  /** Motivo/métrica do evento — vira o filtro "erro contém". */
  reason?: string | null;
  channel?: string | null;
  windowHours?: number;
};

export const TIMELINE_PATH = "/admin/alert-delivery-timeline";

export function buildTimelineDeepLink(input: TimelineDeepLinkInput): string {
  const params = new URLSearchParams();
  params.set("windowHours", String(Math.max(1, Math.min(720, input.windowHours ?? 24))));
  if (input.channel) params.set("channel", input.channel);
  if (input.correlationId) params.set("correlationId", input.correlationId);
  if (input.reason) params.set("reason", input.reason);
  return `${TIMELINE_PATH}?${params.toString()}`;
}

/** Lê os mesmos parâmetros de volta (usado pela página ao hidratar). */
export function parseTimelineDeepLink(search: string): Required<TimelineDeepLinkInput> {
  const p = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const win = Number(p.get("windowHours"));
  return {
    correlationId: p.get("correlationId"),
    reason: p.get("reason"),
    channel: p.get("channel"),
    windowHours: Number.isFinite(win) && win >= 1 && win <= 720 ? win : 24,
  };
}

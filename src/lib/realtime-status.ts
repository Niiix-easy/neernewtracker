/**
 * Estado da conexão de tempo real do painel de notificações.
 *
 * Quando o canal não confirma a inscrição, cai ou dá erro, o painel reverte
 * para polling — estas funções puras concentram essa decisão.
 */
export type RealtimeStatus = "connecting" | "connected" | "polling" | "error" | "paused";

/** Intervalo do polling de contingência (ms). */
export const POLLING_INTERVAL_MS = 15_000;

/** Traduz o status bruto do canal Realtime para o estado do painel. */
export function mapRealtimeStatus(raw: string): RealtimeStatus {
  switch (raw) {
    case "SUBSCRIBED":
      return "connected";
    case "CHANNEL_ERROR":
    case "TIMED_OUT":
      return "error";
    case "CLOSED":
      return "polling";
    default:
      return "connecting";
  }
}

/** Só há polling quando o tempo real não está entregando eventos. */
export function shouldPoll(status: RealtimeStatus): boolean {
  return status === "polling" || status === "error" || status === "connecting";
}

export function describeRealtimeStatus(status: RealtimeStatus): string {
  switch (status) {
    case "connected":
      return "Tempo real conectado";
    case "connecting":
      return "Conectando… (polling ativo)";
    case "polling":
      return "Tempo real indisponível — polling a cada 15s";
    case "error":
      return "Falha no tempo real — polling a cada 15s";
    case "paused":
      return "Atualização automática pausada";
  }
}

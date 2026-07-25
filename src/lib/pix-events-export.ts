/**
 * Exporter do histórico de eventos PIX. Fornece colunas com timestamp,
 * status e "próximo passo" para CSV/XLSX via asyncDownload.
 */
import type { CsvColumn } from "@/lib/csv";

export type PixEventRow = {
  id: string;
  event_type: string;
  message: string | null;
  actor_user_id: string | null;
  created_at: string;
};

const STATUS_LABEL: Record<string, string> = {
  created: "Solicitação criada",
  proof_submitted: "Comprovante enviado",
  approved: "Aprovado",
  rejected: "Recusado",
  canceled: "Cancelado",
  note: "Nota",
};

export function nextStepFor(eventType: string): string {
  switch (eventType) {
    case "created": return "Enviar comprovante do PIX";
    case "proof_submitted": return "Aguardar aprovação do administrador";
    case "approved": return "Nenhuma ação — assinatura ativa";
    case "rejected": return "Abrir nova solicitação com comprovante correto";
    case "canceled": return "Abrir nova solicitação quando desejar";
    default: return "-";
  }
}

export const pixEventColumns: CsvColumn<PixEventRow>[] = [
  { key: "created_at", header: "Data/Hora", value: (r) => new Date(r.created_at).toLocaleString("pt-BR") },
  { key: "created_at_iso", header: "Timestamp ISO", value: (r) => r.created_at },
  { key: "event_type", header: "Evento", value: (r) => r.event_type },
  { key: "status", header: "Status", value: (r) => STATUS_LABEL[r.event_type] ?? r.event_type },
  { key: "message", header: "Mensagem", value: (r) => r.message ?? "" },
  { key: "next_step", header: "Próximo passo", value: (r) => nextStepFor(r.event_type) },
  { key: "actor", header: "Ator (uid)", value: (r) => r.actor_user_id ?? "" },
  { key: "id", header: "Event ID", value: (r) => r.id },
];

export function pixEventsFilename(requestId: string, ext: "csv" | "xlsx"): string {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  return `pix-eventos-${requestId.slice(0, 8)}-${stamp}.${ext === "xlsx" ? "xml" : "csv"}`;
}

/**
 * Labels canônicos usados nos exports de Resumo (PDF/CSV/JSON).
 * Fonte única de verdade — os specs validam ordem/rotulagem contra estas
 * constantes; qualquer mudança no relatório precisa refletir aqui.
 */
export const SUMMARY_REPORT = {
  /** Título obrigatório impresso no topo do PDF. */
  headerTitle: "Resumo agregado",
  /** Cabeçalho da seção de status no PDF. */
  statusSectionLabel: "Status",
  /** Cabeçalho da seção de reasons no PDF. */
  reasonSectionLabel: "Reason",
  /** Ordem canônica das linhas de status (PDF e CSV). */
  statusOrder: [
    "total",
    "running",
    "sent",
    "skipped",
    "failed",
    "missing",
  ] as const,
  /** Header de tabela do CSV (linha após os metadados). */
  csvHeader: ["section", "key", "count"] as const,
  /** Chaves obrigatórias no JSON `countsByStatus`. */
  jsonStatusKeys: [
    "total",
    "running",
    "sent",
    "skipped",
    "failed",
    "missing",
  ] as const,
  /** Metadados chave=valor obrigatórios na linha `# ...` do CSV. */
  csvMetadataKeys: [
    "kind=aggregated_summary",
    "jobId=",
    "attemptedFrom=",
    "attemptedTo=",
    "consideredAttempts=",
    "totalAttempts=",
  ] as const,
};

export type SummaryStatusKey = (typeof SUMMARY_REPORT.statusOrder)[number];

/**
 * MÓDULO INDEPENDENTE — export da simulação de expurgo (retenção).
 * Puro: sem I/O. Gera CSV/JSON com contagens por categoria e datas de corte.
 */
export type PurgeCounts = { audit: number; deliveries: number; exports: number; scanRuns: number };
export type PurgeCuts = { audit: string; deliveries: string; exports: string; scanRuns: string };

export type PurgeSimulation = {
  counts: PurgeCounts;
  cuts: PurgeCuts;
  config: { auditDays: number; deliveriesDays: number; exportsDays: number; scanRunsDays: number };
  generatedAt: string;
};

export const PURGE_EXPORT_SCHEMA_VERSION = 1;

const CATEGORIES: Array<{ key: keyof PurgeCounts; label: string }> = [
  { key: "audit", label: "Trilha de auditoria" },
  { key: "deliveries", label: "Entregas de notificação" },
  { key: "exports", label: "Exports / audit log" },
  { key: "scanRuns", label: "Histórico de scans" },
];

function csvCell(value: unknown): string {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function purgeSimulationTotal(counts: PurgeCounts): number {
  return counts.audit + counts.deliveries + counts.exports + counts.scanRuns;
}

export function purgeSimulationToCsv(sim: PurgeSimulation): string {
  const lines = [
    ["schema_version", "generated_at", "categoria", "registros", "corte_iso", "retencao_dias"].join(","),
  ];
  const days: Record<keyof PurgeCounts, number> = {
    audit: sim.config.auditDays,
    deliveries: sim.config.deliveriesDays,
    exports: sim.config.exportsDays,
    scanRuns: sim.config.scanRunsDays,
  };
  for (const c of CATEGORIES) {
    lines.push(
      [
        PURGE_EXPORT_SCHEMA_VERSION,
        sim.generatedAt,
        c.label,
        sim.counts[c.key] ?? 0,
        sim.cuts[c.key] ?? "",
        days[c.key],
      ]
        .map(csvCell)
        .join(","),
    );
  }
  lines.push(
    [PURGE_EXPORT_SCHEMA_VERSION, sim.generatedAt, "TOTAL", purgeSimulationTotal(sim.counts), "", ""]
      .map(csvCell)
      .join(","),
  );
  return `${lines.join("\n")}\n`;
}

export function purgeSimulationToJson(sim: PurgeSimulation): string {
  return `${JSON.stringify(
    {
      schema_version: PURGE_EXPORT_SCHEMA_VERSION,
      generated_at: sim.generatedAt,
      config: sim.config,
      cutoffs: sim.cuts,
      counts: sim.counts,
      total: purgeSimulationTotal(sim.counts),
      categories: CATEGORIES.map((c) => ({
        key: c.key,
        label: c.label,
        records: sim.counts[c.key] ?? 0,
        cutoff: sim.cuts[c.key] ?? null,
      })),
    },
    null,
    2,
  )}\n`;
}

export function purgeSimulationFileName(format: "csv" | "json", now: Date = new Date()): string {
  return `expurgo-simulacao-${now.toISOString().slice(0, 19).replace(/[:T]/g, "-")}.${format}`;
}

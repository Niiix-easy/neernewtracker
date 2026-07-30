/**
 * MÓDULO INDEPENDENTE — Limites de alerta por perfil e canal.
 *
 * Parte pura (sem I/O): schema de validação, defaults e a montagem da
 * mensagem de teste imediato. Usada tanto pela server function quanto pelos
 * testes automatizados.
 */
import { z } from "zod";

export const THRESHOLD_PROFILES = ["admin", "privilege", "none"] as const;
export const THRESHOLD_CHANNELS = ["webhook", "email"] as const;

export type ThresholdProfile = (typeof THRESHOLD_PROFILES)[number];
export type ThresholdChannel = (typeof THRESHOLD_CHANNELS)[number];

export const ThresholdProfileSchema = z.object({
  id: z.string().uuid().nullable().default(null),
  profile: z.enum(THRESHOLD_PROFILES),
  channel: z.enum(THRESHOLD_CHANNELS),
  rate_limited_pct: z.number().min(0).max(100),
  truncated_pct: z.number().min(0).max(100),
  streaming_failures: z.number().int().min(1).max(1000),
  window_minutes: z.number().int().min(5).max(1440),
  min_volume: z.number().int().min(1).max(10000),
  enabled: z.boolean(),
});

export type ThresholdProfileRow = z.infer<typeof ThresholdProfileSchema> & {
  updated_at?: string | null;
};

export const TestAlertSchema = z.object({
  profile: z.enum(THRESHOLD_PROFILES),
  channel: z.enum(THRESHOLD_CHANNELS),
  metric: z
    .enum(["export_rate_limited_pct", "export_truncated_pct", "export_streaming_failures"])
    .default("export_rate_limited_pct"),
});

export type TestAlertInput = z.infer<typeof TestAlertSchema>;

export const METRIC_LABEL: Record<TestAlertInput["metric"], string> = {
  export_rate_limited_pct: "Rate limiting (429)",
  export_truncated_pct: "Truncamento de export",
  export_streaming_failures: "Falhas de streaming",
};

/** Valor configurado para a métrica escolhida, no perfil/canal indicados. */
export function thresholdFor(
  row: Pick<
    ThresholdProfileRow,
    "rate_limited_pct" | "truncated_pct" | "streaming_failures"
  >,
  metric: TestAlertInput["metric"],
): number {
  if (metric === "export_rate_limited_pct") return Number(row.rate_limited_pct);
  if (metric === "export_truncated_pct") return Number(row.truncated_pct);
  return Number(row.streaming_failures);
}

/** Mensagem determinística do teste imediato (sem efeito colateral). */
export function buildThresholdTestAlert(
  row: ThresholdProfileRow,
  input: TestAlertInput,
  correlationId: string,
): { metric: string; severity: "warning"; subject: string; body: string } {
  const limite = thresholdFor(row, input.metric);
  return {
    metric: `${input.metric}_test`,
    severity: "warning",
    subject: `[TESTE] ${METRIC_LABEL[input.metric]} — perfil ${input.profile} / canal ${input.channel}`,
    body: [
      "Disparo de teste dos limites de alerta (nenhuma anomalia real foi detectada).",
      `Perfil: ${input.profile}`,
      `Canal: ${input.channel}`,
      `Métrica: ${METRIC_LABEL[input.metric]}`,
      `Limite configurado: ${limite}`,
      `Janela: ${row.window_minutes} min · volume mínimo: ${row.min_volume}`,
      `Correlation ID: ${correlationId}`,
    ].join("\n"),
  };
}

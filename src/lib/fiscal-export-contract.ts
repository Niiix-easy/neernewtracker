/**
 * Contrato Zod compartilhado (server + client + E2E) para o export
 * do /admin/fiscal-sefaz (CSV e JSON).
 *
 * - `FiscalExportRequestSchema`: payload aceito por `exportFiscalLogs`.
 * - `FiscalTestRowSchema` / `FiscalFailureRowSchema`: shape das linhas
 *   retornadas em JSON — usadas pelos E2E para validar tipos.
 * - `FISCAL_TEST_CSV_HEADERS` / `FISCAL_FAILURE_CSV_HEADERS`: ordem
 *   canônica dos headers CSV — o CSV deve começar exatamente com
 *   essa string (join com vírgula).
 *
 * Regra: qualquer mudança de campos aqui exige atualização dos E2E.
 */
import { z } from "zod";

export const FiscalExportRequestSchema = z.object({
  kind: z.enum(["test", "failure"]),
  format: z.enum(["csv", "json"]),
  environment: z.enum(["homologacao", "producao", "all"]).default("all"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  onlyErrors: z.boolean().optional(),
  deliveryId: z.string().max(200).optional(),
  deliveryIdMode: z.enum(["exact", "contains"]).default("exact"),
});
export type FiscalExportRequest = z.infer<typeof FiscalExportRequestSchema>;

export const FISCAL_TEST_CSV_HEADERS = [
  "created_at",
  "environment",
  "endpoint",
  "ok",
  "status_code",
  "latency_ms",
  "delivery_id",
  "job_id",
  "detail",
] as const;

export const FISCAL_FAILURE_CSV_HEADERS = [
  "created_at",
  "action",
  "environment",
  "endpoint",
  "status_code",
  "message",
  "actor_id",
] as const;

export const FiscalTestRowSchema = z.object({
  id: z.string().optional(),
  created_at: z.string(),
  environment: z.string().nullable().optional(),
  endpoint: z.string().nullable().optional(),
  ok: z.boolean().nullable().optional(),
  status_code: z.number().nullable().optional(),
  latency_ms: z.number().nullable().optional(),
  delivery_id: z.string().nullable().optional(),
  job_id: z.string().nullable().optional(),
  detail: z.string().nullable().optional(),
}).passthrough();

export const FiscalFailureRowSchema = z.object({
  id: z.string(),
  created_at: z.string(),
  action: z.string(),
  actor_id: z.string().nullable().optional(),
  details: z.string().nullable().optional(),
  payload: z.unknown().optional(),
}).passthrough();

export const FiscalExportResponseSchema = z.object({
  filename: z.string(),
  contentType: z.string(),
  body: z.string(),
  /** deliveryId efetivamente aplicado após normalização/redaction. */
  normalizedDeliveryId: z.string().optional(),
});
export type FiscalExportResponse = z.infer<typeof FiscalExportResponseSchema>;

/** Cabeçalho CSV canônico (linha 1) para validação em E2E. */
export function csvHeaderLine(kind: "test" | "failure"): string {
  const cols = kind === "test" ? FISCAL_TEST_CSV_HEADERS : FISCAL_FAILURE_CSV_HEADERS;
  return cols.join(",");
}

/**
 * Validação formal (schema leve, zero deps) do JSON de resumo baixado
 * ANTES de comparar contagens entre formatos. Falha com mensagem clara
 * apontando o campo ausente/tipo errado.
 *
 * Estrutura esperada (compatível com o gerador atual):
 *   {
 *     jobId: string,
 *     interval: { from: string, to: string },
 *     totals: { total: number, ok: number, failed: number,
 *               skipped?: number, missing?: number },
 *     failsByReason?: Record<string, number>,   // OU
 *     countsByReason?: Record<string, number>,
 *     generatedAt?: string
 *   }
 */

export interface SummaryJsonShape {
  jobId: string;
  interval: { from: string; to: string };
  totals: {
    total: number;
    ok: number;
    failed: number;
    skipped?: number;
    missing?: number;
  };
  failsByReason?: Record<string, number>;
  countsByReason?: Record<string, number>;
  generatedAt?: string;
}

export interface SchemaError {
  path: string;
  expected: string;
  got: string;
}

function typeOf(v: unknown): string {
  if (v === null) return "null";
  if (Array.isArray(v)) return "array";
  return typeof v;
}

function isIsoLike(s: unknown): s is string {
  return typeof s === "string" && /^\d{4}-\d{2}-\d{2}/.test(s);
}

function isNonNegInt(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 && Math.floor(v) === v;
}

function isRecordOfNonNegInts(v: unknown): v is Record<string, number> {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  for (const [, n] of Object.entries(v as Record<string, unknown>)) {
    if (!isNonNegInt(n)) return false;
  }
  return true;
}

/**
 * Valida a estrutura e devolve a lista de erros (vazia = OK). Não lança.
 * Chame `assertSummaryJsonShape` para lançar com mensagem formatada.
 */
export function validateSummaryJsonShape(raw: unknown): SchemaError[] {
  const errs: SchemaError[] = [];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return [{ path: "$", expected: "object", got: typeOf(raw) }];
  }
  const obj = raw as Record<string, unknown>;

  if (typeof obj.jobId !== "string" || !obj.jobId.trim()) {
    errs.push({ path: "jobId", expected: "non-empty string", got: typeOf(obj.jobId) });
  }

  const interval = obj.interval as { from?: unknown; to?: unknown } | undefined;
  if (!interval || typeof interval !== "object") {
    errs.push({ path: "interval", expected: "object", got: typeOf(interval) });
  } else {
    if (!isIsoLike(interval.from))
      errs.push({ path: "interval.from", expected: "ISO date string", got: typeOf(interval.from) });
    if (!isIsoLike(interval.to))
      errs.push({ path: "interval.to", expected: "ISO date string", got: typeOf(interval.to) });
  }

  const totals = obj.totals as Record<string, unknown> | undefined;
  if (!totals || typeof totals !== "object") {
    errs.push({ path: "totals", expected: "object", got: typeOf(totals) });
  } else {
    for (const k of ["total", "ok", "failed"] as const) {
      if (!isNonNegInt(totals[k]))
        errs.push({ path: `totals.${k}`, expected: "non-negative integer", got: typeOf(totals[k]) });
    }
    for (const k of ["skipped", "missing"] as const) {
      if (totals[k] !== undefined && !isNonNegInt(totals[k]))
        errs.push({ path: `totals.${k}`, expected: "non-negative integer or absent", got: typeOf(totals[k]) });
    }
  }

  const reasons = obj.failsByReason ?? obj.countsByReason;
  if (reasons !== undefined && !isRecordOfNonNegInts(reasons)) {
    errs.push({
      path: obj.failsByReason ? "failsByReason" : "countsByReason",
      expected: "Record<string, non-negative integer>",
      got: typeOf(reasons),
    });
  }

  if (obj.generatedAt !== undefined && typeof obj.generatedAt !== "string") {
    errs.push({ path: "generatedAt", expected: "string or absent", got: typeOf(obj.generatedAt) });
  }

  return errs;
}

/** Lança com mensagem formatada quando o JSON não bate com o schema. */
export function assertSummaryJsonShape(raw: unknown): asserts raw is SummaryJsonShape {
  const errs = validateSummaryJsonShape(raw);
  if (errs.length === 0) return;
  const lines = errs.map((e) => `  • ${e.path}: esperado ${e.expected}, recebido ${e.got}`);
  throw new Error(
    `JSON de resumo inconsistente com o schema (${errs.length} erro(s)):\n${lines.join("\n")}`,
  );
}

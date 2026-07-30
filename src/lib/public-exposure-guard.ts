/**
 * MÓDULO INDEPENDENTE — Verificação automática de vazamento de campos
 * internos em payloads públicos.
 *
 * Garante que respostas públicas (ex.: janelas promocionais em /planos)
 * exponham apenas `public_label` e nunca o motivo interno (`reason`),
 * `created_by` e afins. A checagem é feita sobre a FORMA do payload — nunca
 * imprime o conteúdo sensível na mensagem de erro.
 */

/** Campos que jamais podem chegar ao público. */
export const INTERNAL_ONLY_FIELDS = [
  "reason",
  "created_by",
  "decided_by",
  "internal_note",
  "notes",
  "rationale",
] as const;

export type PublicExposureIssue = {
  path: string;
  field: string;
};

function walk(
  value: unknown,
  path: string,
  banned: Set<string>,
  out: PublicExposureIssue[],
  depth = 0,
): void {
  if (depth > 6 || value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((v, i) => walk(v, `${path}[${i}]`, banned, out, depth + 1));
    return;
  }
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (banned.has(k)) out.push({ path: path ? `${path}.${k}` : k, field: k });
    walk(v, path ? `${path}.${k}` : k, banned, out, depth + 1);
  }
}

/** Lista os campos internos encontrados no payload (sem revelar valores). */
export function findInternalLeaks(
  payload: unknown,
  fields: readonly string[] = INTERNAL_ONLY_FIELDS,
): PublicExposureIssue[] {
  const out: PublicExposureIssue[] = [];
  walk(payload, "", new Set(fields), out);
  return out;
}

/**
 * Lança quando o payload público contém campos internos. A mensagem cita
 * apenas os NOMES dos campos e o caminho — nunca os valores.
 */
export function assertNoInternalLeak(
  payload: unknown,
  context: string,
  fields: readonly string[] = INTERNAL_ONLY_FIELDS,
): void {
  const leaks = findInternalLeaks(payload, fields);
  if (leaks.length) {
    throw new Error(
      `[${context}] payload público contém campo(s) interno(s): ${leaks
        .map((l) => l.path)
        .join(", ")}`,
    );
  }
}

/**
 * Valida a forma de uma janela promocional pública: precisa ter
 * `public_label` e não pode ter campos internos.
 */
export function checkPublicWindowShape(row: Record<string, unknown> | null | undefined): {
  ok: boolean;
  problems: string[];
} {
  const problems: string[] = [];
  if (!row || typeof row !== "object") return { ok: false, problems: ["registro ausente"] };
  if (!("public_label" in row)) problems.push("public_label ausente");
  for (const l of findInternalLeaks(row)) problems.push(`campo interno exposto: ${l.field}`);
  return { ok: problems.length === 0, problems };
}

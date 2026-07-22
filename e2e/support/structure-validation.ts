/**
 * Validações formais de estrutura para CSV e JSON de resumo:
 *   • sem chaves duplicadas
 *   • conjunto de chaves esperado (subset/exato configurável)
 *   • ordenação canônica (alfabética por padrão, ou lista explícita)
 *
 * Chame ANTES de calcular o diff — falhas aqui indicam corrupção do
 * arquivo, não divergência semântica.
 */

export type Ordering = "alphabetical" | "as-provided";

export interface StructureRules {
  /** Chaves que DEVEM aparecer. */
  expectedKeys: string[];
  /** Se `true`, o conjunto deve ser EXATAMENTE `expectedKeys`. */
  exact?: boolean;
  /** Ordenação exigida. Se `as-provided`, respeita a ordem em `expectedKeys`. */
  ordering?: Ordering;
}

export interface StructureIssue {
  code:
    | "duplicate-key"
    | "missing-key"
    | "unexpected-key"
    | "wrong-order";
  detail: string;
}

/** Extrai reasons preservando ordem e detectando duplicatas em CSV. */
export function parseCsvReasonEntries(csv: string): {
  entries: Array<{ reason: string; count: number; line: number }>;
  duplicates: string[];
} {
  const lines = csv.replace(/^\uFEFF/, "").split(/\r?\n/);
  const entries: Array<{ reason: string; count: number; line: number }> = [];
  const seen = new Map<string, number>();
  const duplicates: string[] = [];
  lines.forEach((line, i) => {
    if (!line.startsWith("reason,")) return;
    const parts = line.split(",");
    const key = (parts[1] ?? "").trim();
    const val = Number((parts[2] ?? "").trim());
    if (!key) return;
    if (seen.has(key)) {
      duplicates.push(key);
    } else {
      seen.set(key, i + 1);
    }
    entries.push({ reason: key, count: val, line: i + 1 });
  });
  return { entries, duplicates };
}

/**
 * Ordem de chaves em objetos JSON — no JS a ordem de inserção é
 * preservada em `Object.keys`, então usamos isso como "ordem original".
 * Detecta duplicatas via re-parse textual leve.
 */
export function parseJsonReasonEntries(rawText: string, mapPath: "failsByReason" | "countsByReason" | "auto"):
  { keys: string[]; duplicates: string[] } {
  let obj: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(rawText) as Record<string, unknown>;
    const chosen =
      mapPath === "auto"
        ? (parsed.failsByReason ?? parsed.countsByReason)
        : parsed[mapPath];
    if (chosen && typeof chosen === "object" && !Array.isArray(chosen)) {
      obj = chosen as Record<string, unknown>;
    }
  } catch {
    return { keys: [], duplicates: [] };
  }
  const keys = Object.keys(obj);

  // Duplicatas em JSON: JSON.parse silenciosamente sobrescreve. Fazemos
  // uma varredura textual do trecho do mapa para detectá-las.
  const duplicates: string[] = [];
  const anchor =
    mapPath === "auto"
      ? rawText.match(/"failsByReason"\s*:\s*\{|"countsByReason"\s*:\s*\{/)?.[0]
      : `"${mapPath}":`;
  if (anchor) {
    const start = rawText.indexOf(anchor);
    if (start >= 0) {
      const open = rawText.indexOf("{", start);
      if (open >= 0) {
        let depth = 0;
        let end = -1;
        for (let i = open; i < rawText.length; i++) {
          const ch = rawText[i];
          if (ch === "{") depth++;
          else if (ch === "}") {
            depth--;
            if (depth === 0) {
              end = i;
              break;
            }
          }
        }
        if (end > open) {
          const slice = rawText.slice(open, end + 1);
          const seen = new Set<string>();
          const re = /"([^"\\]|\\.)+"\s*:/g;
          let m: RegExpExecArray | null;
          while ((m = re.exec(slice))) {
            const key = m[0].slice(1, m[0].lastIndexOf('"'));
            if (seen.has(key)) duplicates.push(key);
            else seen.add(key);
          }
        }
      }
    }
  }
  return { keys, duplicates };
}

/** Valida chaves + ordenação. Devolve lista de problemas (vazia = OK). */
export function validateKeyStructure(
  keys: string[],
  duplicates: string[],
  rules: StructureRules,
): StructureIssue[] {
  const issues: StructureIssue[] = [];
  for (const d of duplicates) {
    issues.push({ code: "duplicate-key", detail: `chave duplicada: ${d}` });
  }
  const set = new Set(keys);
  for (const k of rules.expectedKeys) {
    if (!set.has(k)) issues.push({ code: "missing-key", detail: `chave ausente: ${k}` });
  }
  if (rules.exact) {
    const expected = new Set(rules.expectedKeys);
    for (const k of keys) {
      if (!expected.has(k))
        issues.push({ code: "unexpected-key", detail: `chave não esperada: ${k}` });
    }
  }
  const ordering = rules.ordering ?? "alphabetical";
  const filtered = keys.filter((k) => rules.expectedKeys.includes(k));
  const expected =
    ordering === "alphabetical"
      ? [...filtered].sort()
      : rules.expectedKeys.filter((k) => set.has(k));
  for (let i = 0; i < filtered.length; i++) {
    if (filtered[i] !== expected[i]) {
      issues.push({
        code: "wrong-order",
        detail: `ordem esperada [${expected.join(",")}], recebida [${filtered.join(",")}]`,
      });
      break;
    }
  }
  return issues;
}

/** Falha com mensagem agregada quando há problemas estruturais. */
export function assertKeyStructure(
  label: string,
  keys: string[],
  duplicates: string[],
  rules: StructureRules,
): void {
  const issues = validateKeyStructure(keys, duplicates, rules);
  if (issues.length === 0) return;
  const lines = issues.map((i) => `  • [${i.code}] ${i.detail}`);
  throw new Error(
    `Estrutura inválida em ${label} (${issues.length} problema(s)):\n${lines.join("\n")}`,
  );
}

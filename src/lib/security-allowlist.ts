/**
 * MÓDULO INDEPENDENTE — Modo allowlist e linha de base dos achados de segurança.
 *
 * Lógica pura (sem banco/rede/React):
 *  - filtra achados por uma allowlist de `internal_id` (aplicar correções só
 *    nos ids escolhidos);
 *  - monta o relatório antes/depois (before/after) por internal_id;
 *  - compara um scan novo com a linha de base e aponta achados inéditos que
 *    devem gerar notificação.
 */

export type FindingLike = {
  scanner_name: string;
  internal_id: string;
  finding_name?: string | null;
  severity?: string | null;
  status?: string | null;
  rationale?: string | null;
};

export type BaselineEntry = {
  scanner_name: string;
  internal_id: string;
  state?: string | null;
};

export function findingKey(f: Pick<FindingLike, "scanner_name" | "internal_id">): string {
  return `${f.scanner_name}:${f.internal_id}`;
}

/** Normaliza a allowlist informada pelo usuário (linhas, vírgulas, espaços). */
export function parseAllowlist(input: string | string[] | null | undefined): string[] {
  const raw = Array.isArray(input) ? input.join("\n") : input ?? "";
  return [
    ...new Set(
      raw
        .split(/[\n,;\s]+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 0 && s.length <= 160),
    ),
  ];
}

export type AllowlistSelection<T extends FindingLike> = {
  selected: T[];
  skipped: T[];
  /** ids da allowlist sem achado correspondente. */
  missing: string[];
};

/** Seleciona apenas os achados cujo internal_id está na allowlist. */
export function applyAllowlist<T extends FindingLike>(
  findings: T[],
  allowlist: string | string[],
): AllowlistSelection<T> {
  const ids = new Set(parseAllowlist(allowlist));
  const list = findings ?? [];
  if (!ids.size) return { selected: [], skipped: list, missing: [] };
  const selected = list.filter((f) => ids.has(f.internal_id));
  const found = new Set(selected.map((f) => f.internal_id));
  return {
    selected,
    skipped: list.filter((f) => !ids.has(f.internal_id)),
    missing: [...ids].filter((id) => !found.has(id)),
  };
}

export type BeforeAfterEntry = {
  internal_id: string;
  scanner_name: string;
  before: { status: string; severity: string } | null;
  after: { status: string; severity: string } | null;
  change: "fixed" | "ignored" | "regressed" | "unchanged" | "new" | "gone";
};

const norm = (v: string | null | undefined, fallback: string) => (v && v.trim() ? v.trim() : fallback);

/** Relatório antes/depois restrito aos internal_ids da allowlist. */
export function buildBeforeAfterReport(
  before: FindingLike[],
  after: FindingLike[],
  allowlist: string | string[],
): { entries: BeforeAfterEntry[]; summary: Record<BeforeAfterEntry["change"], number> } {
  const ids = parseAllowlist(allowlist);
  const beforeMap = new Map(before?.map((f) => [f.internal_id, f]) ?? []);
  const afterMap = new Map(after?.map((f) => [f.internal_id, f]) ?? []);

  const entries: BeforeAfterEntry[] = ids.map((id) => {
    const b = beforeMap.get(id) ?? null;
    const a = afterMap.get(id) ?? null;
    const bs = b ? { status: norm(b.status, "open"), severity: norm(b.severity, "warn") } : null;
    const as = a ? { status: norm(a.status, "open"), severity: norm(a.severity, "warn") } : null;

    let change: BeforeAfterEntry["change"] = "unchanged";
    if (!bs && as) change = "new";
    else if (bs && !as) change = "gone";
    else if (bs && as) {
      if (bs.status !== "fixed" && as.status === "fixed") change = "fixed";
      else if (bs.status !== "ignored" && as.status === "ignored") change = "ignored";
      else if (bs.status !== "open" && as.status === "open") change = "regressed";
    }

    return {
      internal_id: id,
      scanner_name: norm(a?.scanner_name ?? b?.scanner_name, "unknown"),
      before: bs,
      after: as,
      change,
    };
  });

  const summary = entries.reduce(
    (acc, e) => ({ ...acc, [e.change]: (acc[e.change] ?? 0) + 1 }),
    { fixed: 0, ignored: 0, regressed: 0, unchanged: 0, new: 0, gone: 0 } as Record<
      BeforeAfterEntry["change"],
      number
    >,
  );
  return { entries, summary };
}

export type NewFindingAlert = {
  scanner_name: string;
  internal_id: string;
  finding_name: string | null;
  severity: string;
};

/**
 * Achados do scan atual que não estão na linha de base nem na lista de
 * exceções — são os que devem gerar notificação.
 */
export function detectNewFindings(
  current: FindingLike[],
  baseline: BaselineEntry[],
  exceptions: BaselineEntry[] = [],
  options: { minSeverity?: "info" | "warn" | "error" | "critical" } = {},
): NewFindingAlert[] {
  const order = { info: 0, warn: 1, error: 2, critical: 3 } as const;
  const min = order[options.minSeverity ?? "warn"];
  const known = new Set([
    ...(baseline ?? []).map(findingKey),
    ...(exceptions ?? []).map(findingKey),
  ]);
  return (current ?? [])
    .filter((f) => (f.status ?? "open") === "open")
    .filter((f) => !known.has(findingKey(f)))
    .filter((f) => {
      const sev = (f.severity ?? "warn") as keyof typeof order;
      return (order[sev] ?? 1) >= min;
    })
    .map((f) => ({
      scanner_name: f.scanner_name,
      internal_id: f.internal_id,
      finding_name: f.finding_name ?? null,
      severity: f.severity ?? "warn",
    }));
}

/** Mensagem única (Slack/interna) para novos achados. */
export function buildNewFindingsMessage(
  alerts: NewFindingAlert[],
  correlationId: string,
  baseUrl?: string | null,
): { subject: string; text: string } {
  const link = `${(baseUrl ?? "").replace(/\/+$/, "")}/admin/security-findings`;
  const subject = `🚨 ${alerts.length} novo(s) achado(s) de segurança fora da linha de base`;
  const text = [
    subject,
    `Correlation id: ${correlationId}`,
    ...alerts.map((a) => `• [${a.severity}] ${a.internal_id} — ${a.finding_name ?? "sem título"}`),
    `Detalhes: ${link}`,
  ].join("\n");
  return { subject, text };
}

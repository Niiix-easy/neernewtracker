#!/usr/bin/env bun
/**
 * Compara dois runs (baseline vs candidate) pelo par `jobId` + `interval`
 * emitido no `filtersSnapshot` de cada `reason-diff-*.json`, e produz:
 *
 *   • `run-diff-comparison.json` — dados estruturados por combo:
 *       - newlyDivergent  → motivos que passaram a estar fora da tolerância
 *       - resolved        → motivos que deixaram de estar fora da tolerância
 *       - stillDivergent  → motivos ainda fora da tolerância
 *       - toleranceShift  → motivos que mudaram de "dentro" ↔ "fora"
 *       - baselineOnly / candidateOnly → combos exclusivos a cada run
 *
 *   • `run-diff-comparison.md` — resumo humano legível.
 *
 * Uso:
 *   bun scripts/compare-runs.ts \
 *     --baseline path/to/run-A/run-diff-summary.json \
 *     --candidate path/to/run-B/run-diff-summary.json \
 *     [--out .] [--fail-on-regression]
 *
 * Aceita também um diretório: se `--baseline`/`--candidate` for pasta, o
 * script procura por `run-diff-summary.json` dentro dela.
 *
 * Exit codes:
 *   0  sem regressões (ou --fail-on-regression não passado)
 *   1  erro
 *   4  regressões detectadas (com --fail-on-regression)
 */
import { readFile, writeFile, stat } from "node:fs/promises";
import { join, resolve } from "node:path";

interface ReasonEntry {
  reason: string;
  pdf: number;
  csv: number;
  json: number;
  deltaPdf: number;
  deltaCsv: number;
  toleranceApplied: number;
}

interface Combo {
  slug: string;
  status: "ok" | "within_tolerance" | "out_of_tolerance";
  filtersSnapshot: Record<string, unknown>;
  divergentReasons: ReasonEntry[];
  toleratedReasons: ReasonEntry[];
  counts: { divergent: number; tolerated: number; total: number };
}

interface RunSummary {
  schema: string;
  runId: string | null;
  generatedAt: string;
  totals: Record<string, number>;
  combos: Combo[];
}

async function loadSummary(p: string): Promise<{ path: string; data: RunSummary }> {
  let target = resolve(p);
  const st = await stat(target).catch(() => null);
  if (!st) throw new Error(`Arquivo/diretório não encontrado: ${p}`);
  if (st.isDirectory()) target = join(target, "run-diff-summary.json");
  const data = JSON.parse(await readFile(target, "utf8")) as RunSummary;
  if (data.schema !== "run-diff-summary/v1") {
    throw new Error(`Schema inesperado em ${target}: ${data.schema}`);
  }
  return { path: target, data };
}

function comboKey(c: Combo): string {
  const fs = c.filtersSnapshot ?? {};
  const jobId = (fs.jobId as string | undefined) ?? "";
  const interval =
    (fs.interval as string | undefined) ??
    (fs.intervalLabel as string | undefined) ??
    JSON.stringify(fs.interval ?? null);
  // fallback para slug quando jobId+interval não identificam
  return `${jobId}::${interval}::${c.slug}`;
}

function indexReasons(entries: ReasonEntry[]): Map<string, ReasonEntry> {
  const m = new Map<string, ReasonEntry>();
  for (const e of entries) m.set(e.reason, e);
  return m;
}

interface ComboDiff {
  key: string;
  slug: string;
  jobId?: string;
  interval?: unknown;
  baselineStatus: Combo["status"];
  candidateStatus: Combo["status"];
  newlyDivergent: ReasonEntry[];
  resolved: ReasonEntry[];
  stillDivergent: {
    reason: string;
    baseline: ReasonEntry;
    candidate: ReasonEntry;
    changed: boolean;
  }[];
  toleranceShift: {
    reason: string;
    from: "within" | "out";
    to: "within" | "out";
    baseline: ReasonEntry;
    candidate: ReasonEntry;
  }[];
}

function compareCombo(base: Combo, cand: Combo): ComboDiff {
  const baseOut = indexReasons(base.divergentReasons);
  const candOut = indexReasons(cand.divergentReasons);
  const baseTol = indexReasons(base.toleratedReasons);
  const candTol = indexReasons(cand.toleratedReasons);

  const newlyDivergent: ReasonEntry[] = [];
  const resolved: ReasonEntry[] = [];
  const stillDivergent: ComboDiff["stillDivergent"] = [];
  const toleranceShift: ComboDiff["toleranceShift"] = [];

  for (const [reason, cEntry] of candOut) {
    const bEntry = baseOut.get(reason);
    if (bEntry) {
      const changed =
        bEntry.pdf !== cEntry.pdf ||
        bEntry.csv !== cEntry.csv ||
        bEntry.json !== cEntry.json ||
        bEntry.deltaPdf !== cEntry.deltaPdf ||
        bEntry.deltaCsv !== cEntry.deltaCsv;
      stillDivergent.push({ reason, baseline: bEntry, candidate: cEntry, changed });
    } else if (baseTol.has(reason)) {
      toleranceShift.push({
        reason,
        from: "within",
        to: "out",
        baseline: baseTol.get(reason)!,
        candidate: cEntry,
      });
    } else {
      newlyDivergent.push(cEntry);
    }
  }
  for (const [reason, bEntry] of baseOut) {
    if (candOut.has(reason)) continue;
    if (candTol.has(reason)) {
      toleranceShift.push({
        reason,
        from: "out",
        to: "within",
        baseline: bEntry,
        candidate: candTol.get(reason)!,
      });
    } else {
      resolved.push(bEntry);
    }
  }

  const fs = cand.filtersSnapshot ?? base.filtersSnapshot ?? {};
  return {
    key: comboKey(cand),
    slug: cand.slug,
    jobId: fs.jobId as string | undefined,
    interval: fs.interval,
    baselineStatus: base.status,
    candidateStatus: cand.status,
    newlyDivergent,
    resolved,
    stillDivergent,
    toleranceShift,
  };
}

function renderMd(
  baseline: RunSummary,
  candidate: RunSummary,
  comboDiffs: ComboDiff[],
  baselineOnly: Combo[],
  candidateOnly: Combo[],
): string {
  const totalNew = comboDiffs.reduce((n, c) => n + c.newlyDivergent.length, 0);
  const totalResolved = comboDiffs.reduce((n, c) => n + c.resolved.length, 0);
  const totalShift = comboDiffs.reduce((n, c) => n + c.toleranceShift.length, 0);
  const lines = [
    "# Comparação de runs — cross-format diff",
    "",
    `- Baseline: \`${baseline.runId ?? "(sem runId)"}\` — ${baseline.generatedAt}`,
    `- Candidate: \`${candidate.runId ?? "(sem runId)"}\` — ${candidate.generatedAt}`,
    "",
    "## Totais",
    "",
    `- Combos comparados (pareados por jobId+interval): **${comboDiffs.length}**`,
    `- Combos exclusivos do baseline: **${baselineOnly.length}**`,
    `- Combos exclusivos do candidate: **${candidateOnly.length}**`,
    `- 🔴 Motivos passaram a divergir (regressões): **${totalNew}**`,
    `- 🟢 Motivos deixaram de divergir: **${totalResolved}**`,
    `- 🔁 Motivos com mudança de tolerância: **${totalShift}**`,
    "",
  ];
  for (const c of comboDiffs) {
    if (!c.newlyDivergent.length && !c.resolved.length && !c.toleranceShift.length && !c.stillDivergent.length)
      continue;
    lines.push(
      `## ${c.slug}${c.jobId ? ` — job \`${c.jobId}\`` : ""} — ${c.baselineStatus} → ${c.candidateStatus}`,
    );
    lines.push("");
    if (c.newlyDivergent.length) {
      lines.push("**🔴 Passaram a divergir:**");
      for (const r of c.newlyDivergent)
        lines.push(`  - \`${r.reason}\` — pdf=${r.pdf}, csv=${r.csv}, json=${r.json}, tol=${r.toleranceApplied}`);
    }
    if (c.resolved.length) {
      lines.push("**🟢 Resolvidos:**");
      for (const r of c.resolved)
        lines.push(`  - \`${r.reason}\` — (baseline pdf=${r.pdf}, csv=${r.csv}, json=${r.json})`);
    }
    if (c.toleranceShift.length) {
      lines.push("**🔁 Mudança de tolerância:**");
      for (const s of c.toleranceShift) lines.push(`  - \`${s.reason}\` — ${s.from} → ${s.to}`);
    }
    lines.push("");
  }
  if (baselineOnly.length) {
    lines.push("## Combos apenas no baseline");
    for (const c of baselineOnly) lines.push(`- ${c.slug} (${c.status})`);
    lines.push("");
  }
  if (candidateOnly.length) {
    lines.push("## Combos apenas no candidate");
    for (const c of candidateOnly) lines.push(`- ${c.slug} (${c.status})`);
    lines.push("");
  }
  return lines.join("\n");
}

async function main() {
  const argv = process.argv.slice(2);
  const args: Record<string, string> = {};
  const flags = new Set<string>();
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--")) continue;
    const key = a.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith("--")) flags.add(key);
    else {
      args[key] = next;
      i++;
    }
  }
  if (!args.baseline || !args.candidate) {
    console.error(
      "Uso: compare-runs.ts --baseline <path> --candidate <path> [--out <dir>] [--fail-on-regression]",
    );
    process.exit(2);
  }
  const outDir = resolve(args.out ?? ".");

  const baseline = await loadSummary(args.baseline);
  const candidate = await loadSummary(args.candidate);

  const baseByKey = new Map(baseline.data.combos.map((c) => [comboKey(c), c]));
  const candByKey = new Map(candidate.data.combos.map((c) => [comboKey(c), c]));

  const comboDiffs: ComboDiff[] = [];
  for (const [key, cand] of candByKey) {
    const base = baseByKey.get(key);
    if (base) comboDiffs.push(compareCombo(base, cand));
  }
  const baselineOnly = baseline.data.combos.filter((c) => !candByKey.has(comboKey(c)));
  const candidateOnly = candidate.data.combos.filter((c) => !baseByKey.has(comboKey(c)));

  const totalNew = comboDiffs.reduce((n, c) => n + c.newlyDivergent.length, 0);
  const totalResolved = comboDiffs.reduce((n, c) => n + c.resolved.length, 0);
  const totalShift = comboDiffs.reduce((n, c) => n + c.toleranceShift.length, 0);

  const payload = {
    schema: "run-diff-comparison/v1",
    generatedAt: new Date().toISOString(),
    baseline: { path: baseline.path, runId: baseline.data.runId, generatedAt: baseline.data.generatedAt },
    candidate: {
      path: candidate.path,
      runId: candidate.data.runId,
      generatedAt: candidate.data.generatedAt,
    },
    totals: {
      pairedCombos: comboDiffs.length,
      baselineOnlyCombos: baselineOnly.length,
      candidateOnlyCombos: candidateOnly.length,
      newlyDivergentReasons: totalNew,
      resolvedReasons: totalResolved,
      toleranceShiftReasons: totalShift,
    },
    combos: comboDiffs,
    baselineOnly: baselineOnly.map((c) => ({ slug: c.slug, status: c.status })),
    candidateOnly: candidateOnly.map((c) => ({ slug: c.slug, status: c.status })),
  };

  const jsonPath = join(outDir, "run-diff-comparison.json");
  const mdPath = join(outDir, "run-diff-comparison.md");
  await writeFile(jsonPath, JSON.stringify(payload, null, 2));
  await writeFile(mdPath, renderMd(baseline.data, candidate.data, comboDiffs, baselineOnly, candidateOnly));

  console.log(`Comparação escrita:\n  ${jsonPath}\n  ${mdPath}`);
  console.log(
    `Regressões: ${totalNew} · Resolvidos: ${totalResolved} · Shifts: ${totalShift} · Pareados: ${comboDiffs.length}`,
  );

  if (flags.has("fail-on-regression") && totalNew > 0) {
    console.error(`::error::${totalNew} motivo(s) passaram a divergir — falha exigida por --fail-on-regression`);
    process.exit(4);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

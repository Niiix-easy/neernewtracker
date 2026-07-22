#!/usr/bin/env bun
/**
 * Replay offline do diff PDF ≡ CSV ≡ JSON a partir dos artefatos salvos
 * pelo teste E2E. Regenera:
 *   • `reason-diff-replay.{json,html}`
 *   • `checksums.{json,md}`
 * SEM baixar de novo.
 *
 * Validações antes de comparar (falha com erro claro):
 *   1) JSON baixado respeita o schema formal (`assertSummaryJsonShape`).
 *   2) Estrutura CSV/JSON (sem duplicatas, chaves esperadas, ordenação)
 *      conforme `e2e/config/cross-format-diff.config.json`.
 *   3) Snapshot de filtros do `reason-diff-*.json` original bate com o
 *      `jobId` / `interval` do JSON baixado.
 *   4) MD5/SHA-256 recalculados batem com os checksums originais (se
 *      houver `checksums.json` no diretório) — detecta artefato trocado.
 *
 * Uso:
 *   bun scripts/replay-cross-format-diff.ts \
 *     --dir test-results/<test>/ \
 *     [--config e2e/config/cross-format-diff.config.json] \
 *     [--combo <slug>] \
 *     [--tolerance-mode strict|absolute|relative] \
 *     [--tolerance-default 0] \
 *     [--tolerance-json '{"timeout":2}'] \
 *     [--out replay-output/]
 *
 * Flags CLI (tolerance-*) sobrescrevem o config carregado.
 */
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, relative, resolve, basename } from "node:path";
import {
  buildReasonDiff,
  renderReasonDiffHtml,
  type ReasonCounts,
  type FilterSnapshot,
  type ToleranceConfig,
} from "../e2e/support/reason-diff";
import { computeChecksums } from "../e2e/support/checksum-report";
import { assertSummaryJsonShape } from "../e2e/support/json-schema";
import {
  assertKeyStructure,
  parseCsvReasonEntries,
  parseJsonReasonEntries,
} from "../e2e/support/structure-validation";
import { loadDiffConfig, expectedKeysFor, type DiffConfigFile } from "../e2e/support/diff-config";

interface Args {
  dir: string;
  out: string;
  configPath?: string;
  combo?: string;
  overrides: Partial<ToleranceConfig>;
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i] ?? "";
  }
  if (!args.dir) {
    console.error("Uso: replay-cross-format-diff.ts --dir <artifacts-dir> [--config <path>] [--combo <slug>] ...");
    process.exit(2);
  }
  const overrides: Partial<ToleranceConfig> = {};
  if (args["tolerance-mode"]) overrides.mode = args["tolerance-mode"] as ToleranceConfig["mode"];
  if (args["tolerance-default"] !== undefined) overrides.defaultTolerance = Number(args["tolerance-default"]);
  if (args["tolerance-json"]) overrides.perReason = JSON.parse(args["tolerance-json"]) as Record<string, number>;
  return {
    dir: resolve(args.dir),
    out: resolve(args.out ?? join(args.dir, "replay-output")),
    configPath: args.config,
    combo: args.combo,
    overrides,
  };
}

async function walk(dir: string, depth = 3): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...(await walk(p, depth - 1)));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function pdfReasonCounts(text: string): ReasonCounts {
  const section = text.slice(text.indexOf("Reason"));
  const out: ReasonCounts = {};
  const re = /([a-z][a-z0-9_-]{1,30})\s+(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(section))) if (!(m[1] in out)) out[m[1]] = Number(m[2]);
  return out;
}

function extractPdfText(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const chunks: string[] = [];
  const re = /\(([^\\()]{1,120})\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) chunks.push(m[1]);
  return chunks.join(" ");
}

interface PriorDiff {
  path: string;
  filtersSnapshot?: FilterSnapshot;
  checksums?: Record<string, { md5?: string; sha256?: string; filename?: string }>;
}

async function loadPriorDiff(files: string[], comboFilter?: string): Promise<PriorDiff | null> {
  const candidates = files.filter((f) => /reason-diff-.+\.json$/.test(basename(f)));
  const chosen = comboFilter
    ? candidates.find((f) => basename(f).includes(comboFilter))
    : candidates[0];
  if (!chosen) return null;
  try {
    const parsed = JSON.parse(await readFile(chosen, "utf8")) as PriorDiff;
    return { ...parsed, path: chosen };
  } catch {
    return null;
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(args.out, { recursive: true });

  const cfg: DiffConfigFile = await loadDiffConfig(args.configPath);
  const tolerance: ToleranceConfig = {
    mode: args.overrides.mode ?? cfg.tolerance.mode,
    defaultTolerance:
      args.overrides.defaultTolerance ?? cfg.tolerance.defaultTolerance,
    perReason: args.overrides.perReason ?? cfg.tolerance.perReason,
  };

  const files = await walk(args.dir);
  const pdfPath = files.find((f) => f.toLowerCase().endsWith(".pdf"));
  const csvPath = files.find((f) => f.toLowerCase().endsWith(".csv"));
  const jsonPath = files.find(
    (f) => f.toLowerCase().endsWith(".json") && !/(envelope|checksums|reason-diff)/i.test(f),
  );
  if (!pdfPath || !csvPath || !jsonPath) {
    console.error("Artefatos ausentes:", { pdfPath, csvPath, jsonPath });
    process.exit(3);
  }

  const [pdfBuf, csvBuf, jsonBuf] = await Promise.all([
    readFile(pdfPath),
    readFile(csvPath),
    readFile(jsonPath),
  ]);

  // (1) Schema formal.
  const jsonText = jsonBuf.toString("utf8");
  const jsonRaw: unknown = JSON.parse(jsonText);
  assertSummaryJsonShape(jsonRaw);
  const jsonParsed = jsonRaw as {
    failsByReason?: ReasonCounts;
    countsByReason?: ReasonCounts;
    jobId: string;
    interval: { from: string; to: string };
  };
  const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};

  // Prior diff + combo -> chaves esperadas.
  const prior = await loadPriorDiff(files, args.combo);
  const comboSlug =
    args.combo ??
    prior?.path
      ?.match(/reason-diff-(.+)\.json$/)?.[1] ??
    "replay";
  const expectedKeys = expectedKeysFor(cfg, comboSlug);

  // (2) Estrutura CSV/JSON com regras do config versionado.
  const csvText = csvBuf.toString("utf8").replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const { entries: csvEntries, duplicates: csvDup } = parseCsvReasonEntries(csvText);
  assertKeyStructure(
    "CSV.failsByReason",
    csvEntries.map((e) => e.reason),
    csvDup,
    { expectedKeys, exact: cfg.structure.exact, ordering: cfg.structure.ordering },
  );
  const { keys: jsonKeys, duplicates: jsonDup } = parseJsonReasonEntries(jsonText, "auto");
  assertKeyStructure("JSON.failsByReason", jsonKeys, jsonDup, {
    expectedKeys,
    exact: cfg.structure.exact,
    ordering: cfg.structure.ordering,
  });

  // (3) Snapshot: jobId/interval do JSON precisam bater com o snapshot antigo.
  const snapshotMismatches: string[] = [];
  if (prior?.filtersSnapshot) {
    const s = prior.filtersSnapshot;
    if (s.jobId && s.jobId !== jsonParsed.jobId)
      snapshotMismatches.push(`jobId: snapshot=${s.jobId} vs artefato=${jsonParsed.jobId}`);
    if (s.from && s.from !== jsonParsed.interval.from)
      snapshotMismatches.push(`interval.from: snapshot=${s.from} vs artefato=${jsonParsed.interval.from}`);
    if (s.to && s.to !== jsonParsed.interval.to)
      snapshotMismatches.push(`interval.to: snapshot=${s.to} vs artefato=${jsonParsed.interval.to}`);
  }

  // (4) Checksums: se `checksums.json` existir no run, comparar.
  const checksumsFile = files.find((f) => basename(f) === "checksums.json");
  const recomputed = {
    pdf: { ...computeChecksums(pdfBuf), filename: relative(args.dir, pdfPath) },
    csv: { ...computeChecksums(csvBuf), filename: relative(args.dir, csvPath) },
    json: { ...computeChecksums(jsonBuf), filename: relative(args.dir, jsonPath) },
  };
  if (checksumsFile) {
    try {
      const prev = JSON.parse(await readFile(checksumsFile, "utf8")) as Array<{
        kind: "pdf" | "csv" | "json";
        md5: string;
        sha256: string;
      }>;
      for (const e of prev) {
        const now = recomputed[e.kind];
        if (!now) continue;
        if (now.md5 !== e.md5)
          snapshotMismatches.push(`checksum ${e.kind}.md5: original=${e.md5} vs replay=${now.md5}`);
        if (now.sha256 !== e.sha256)
          snapshotMismatches.push(`checksum ${e.kind}.sha256: original=${e.sha256} vs replay=${now.sha256}`);
      }
    } catch {
      /* ignore */
    }
  }

  if (snapshotMismatches.length) {
    console.error(
      `Replay abortado: artefatos não correspondem ao snapshot/schema original:\n${snapshotMismatches
        .map((m) => `  • ${m}`)
        .join("\n")}`,
    );
    process.exit(4);
  }

  // Diff.
  const csvCounts = Object.fromEntries(csvEntries.map((e) => [e.reason, e.count]));
  const pdfCounts = pdfReasonCounts(extractPdfText(pdfBuf));
  const diff = buildReasonDiff({ pdf: pdfCounts, csv: csvCounts, json: jsonCounts, tolerance });

  const filtersSnapshot: FilterSnapshot =
    prior?.filtersSnapshot ?? {
      jobId: jsonParsed.jobId,
      from: jsonParsed.interval.from,
      to: jsonParsed.interval.to,
      reasons: Object.keys(jsonCounts),
      pageSize: 0,
      extra: { source: "replay", replayedAt: new Date().toISOString() },
    };

  const payload = {
    generatedAt: new Date().toISOString(),
    filtersSnapshot,
    comparisonMode: diff.toleranceConfig.mode,
    toleranceConfig: diff.toleranceConfig,
    checksums: recomputed,
    artifactLinks: {
      pdf: relative(args.out, pdfPath),
      csv: relative(args.out, csvPath),
      json: relative(args.out, jsonPath),
    },
    hasDivergence: diff.hasDivergence,
    summary: diff.summary,
    divergent: diff.divergent,
    tolerated: diff.tolerated,
    rows: diff.rows,
  };

  await writeFile(join(args.out, "reason-diff-replay.json"), JSON.stringify(payload, null, 2));
  await writeFile(join(args.out, "reason-diff-replay.html"), renderReasonDiffHtml(payload));

  const entries = (["pdf", "csv", "json"] as const).map((k) => ({
    kind: k,
    filename: recomputed[k].filename,
    byteLength: (k === "pdf" ? pdfBuf : k === "csv" ? csvBuf : jsonBuf).length,
    md5: recomputed[k].md5,
    sha256: recomputed[k].sha256,
    capturedAt: payload.generatedAt,
  }));
  await writeFile(join(args.out, "checksums.json"), JSON.stringify(entries, null, 2));
  const md = [
    "# Checksums (replay)",
    "",
    "| Kind | Filename | Bytes | MD5 | SHA-256 |",
    "|------|----------|-------|-----|---------|",
    ...entries.map((e) => `| ${e.kind} | ${e.filename} | ${e.byteLength} | \`${e.md5}\` | \`${e.sha256}\` |`),
    "",
  ].join("\n");
  await writeFile(join(args.out, "checksums.md"), md);

  console.log(diff.summary);
  console.log(`Saída em: ${args.out}`);
  process.exit(diff.hasDivergence ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

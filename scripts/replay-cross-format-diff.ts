#!/usr/bin/env bun
/**
 * Replay offline do diff PDF ≡ CSV ≡ JSON a partir dos artefatos salvos
 * pelo teste E2E (arquivos + envelope-*.json). Regenera:
 *   • `reason-diff-<slug>.json` + `.html`
 *   • `checksums.json` + `.md`
 * SEM baixar de novo — útil para investigar falha cross-browser localmente.
 *
 * Uso:
 *   bun scripts/replay-cross-format-diff.ts \
 *     --dir test-results/<test>/  \
 *     [--tolerance-mode strict|absolute|relative] \
 *     [--tolerance-default 0] \
 *     [--tolerance-json '{"timeout":2}'] \
 *     [--out replay-output/]
 *
 * Detecta automaticamente PDF/CSV/JSON e envelope-*.json no diretório
 * (recursivo, 1 nível). O snapshot de filtros vem do `reason-diff-*.json`
 * original se existir, senão de `envelope-*.json.headers` ou args.
 */
import { readdir, readFile, mkdir, writeFile } from "node:fs/promises";
import { join, extname, relative, resolve } from "node:path";
import {
  buildReasonDiff,
  renderReasonDiffHtml,
  type ReasonCounts,
  type FilterSnapshot,
  type ToleranceConfig,
} from "../e2e/support/reason-diff";
import { computeChecksums } from "../e2e/support/checksum-report";

interface Args {
  dir: string;
  out: string;
  tolerance: ToleranceConfig;
}

function parseArgs(argv: string[]): Args {
  const args: Record<string, string> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) args[a.slice(2)] = argv[++i] ?? "";
  }
  if (!args.dir) {
    console.error("Uso: replay-cross-format-diff.ts --dir <artifacts-dir> [--out <dir>] ...");
    process.exit(2);
  }
  const tolerance: ToleranceConfig = {
    mode: (args["tolerance-mode"] as ToleranceConfig["mode"]) ?? "strict",
    defaultTolerance: Number(args["tolerance-default"] ?? 0),
    perReason: args["tolerance-json"] ? (JSON.parse(args["tolerance-json"]) as Record<string, number>) : {},
  };
  return {
    dir: resolve(args.dir),
    out: resolve(args.out ?? join(args.dir, "replay-output")),
    tolerance,
  };
}

async function walk(dir: string, depth = 2): Promise<string[]> {
  const out: string[] = [];
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory() && depth > 0) out.push(...(await walk(p, depth - 1)));
    else if (e.isFile()) out.push(p);
  }
  return out;
}

function pickByExt(files: string[], ext: string): string | undefined {
  return files.find((f) => extname(f).toLowerCase() === ext);
}

function pdfReasonCounts(text: string): ReasonCounts {
  const section = text.slice(text.indexOf("Reason"));
  const out: ReasonCounts = {};
  // Extrai pares "<palavra> <número>" da seção Reason.
  const re = /([a-z][a-z0-9_-]{1,30})\s+(\d+)/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(section))) {
    if (!(m[1] in out)) out[m[1]] = Number(m[2]);
  }
  return out;
}

function csvReasonCounts(csv: string): ReasonCounts {
  const out: ReasonCounts = {};
  for (const line of csv.replace(/^\uFEFF/, "").split(/\r?\n/)) {
    if (!line.startsWith("reason,")) continue;
    const [, key, n] = line.split(",");
    if (key && n) out[key.trim()] = Number(n.trim());
  }
  return out;
}

/** Extrai texto ASCII visível do PDF (parcial, suficiente para reasons). */
function extractPdfText(buf: Buffer): string {
  // Tokens (...) em streams Tj — extração leve, sem deps.
  const raw = buf.toString("latin1");
  const chunks: string[] = [];
  const re = /\(([^\\()]{1,120})\)\s*Tj/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw))) chunks.push(m[1]);
  return chunks.join(" ");
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  await mkdir(args.out, { recursive: true });

  const files = await walk(args.dir);
  const pdfPath = files.find((f) => f.toLowerCase().endsWith(".pdf"));
  const csvPath = files.find((f) => f.toLowerCase().endsWith(".csv"));
  const jsonCandidates = files.filter(
    (f) => f.toLowerCase().endsWith(".json") && !/(envelope|checksums|reason-diff)/i.test(f),
  );
  const jsonPath = jsonCandidates[0];

  if (!pdfPath || !csvPath || !jsonPath) {
    console.error("Artefatos ausentes:", { pdfPath, csvPath, jsonPath });
    process.exit(3);
  }

  const [pdfBuf, csvBuf, jsonBuf] = await Promise.all([
    readFile(pdfPath),
    readFile(csvPath),
    readFile(jsonPath),
  ]);

  const jsonParsed = JSON.parse(jsonBuf.toString("utf8")) as {
    failsByReason?: ReasonCounts;
    countsByReason?: ReasonCounts;
    jobId?: string;
    interval?: { from: string; to: string };
  };
  const jsonCounts = jsonParsed.failsByReason ?? jsonParsed.countsByReason ?? {};
  const csvCounts = csvReasonCounts(csvBuf.toString("utf8"));
  const pdfCounts = pdfReasonCounts(extractPdfText(pdfBuf));

  const diff = buildReasonDiff({
    pdf: pdfCounts,
    csv: csvCounts,
    json: jsonCounts,
    tolerance: args.tolerance,
  });

  // Snapshot de filtros: usa reason-diff-*.json antigo se existir.
  const prevDiff = files.find((f) => /reason-diff-.*\.json$/i.test(f));
  let filtersSnapshot: FilterSnapshot = {
    jobId: jsonParsed.jobId ?? "unknown",
    from: jsonParsed.interval?.from ?? "",
    to: jsonParsed.interval?.to ?? "",
    reasons: Object.keys(jsonCounts),
    pageSize: 0,
    extra: { source: "replay", replayedAt: new Date().toISOString() },
  };
  if (prevDiff) {
    try {
      const prev = JSON.parse(await readFile(prevDiff, "utf8")) as { filtersSnapshot?: FilterSnapshot };
      if (prev.filtersSnapshot) filtersSnapshot = { ...prev.filtersSnapshot, extra: { ...(prev.filtersSnapshot.extra ?? {}), replayedAt: new Date().toISOString() } };
    } catch {
      /* ignore */
    }
  }

  const checksums = {
    pdf: { ...computeChecksums(pdfBuf), filename: relative(args.dir, pdfPath) },
    csv: { ...computeChecksums(csvBuf), filename: relative(args.dir, csvPath) },
    json: { ...computeChecksums(jsonBuf), filename: relative(args.dir, jsonPath) },
  };

  const payload = {
    generatedAt: new Date().toISOString(),
    filtersSnapshot,
    comparisonMode: diff.toleranceConfig.mode,
    toleranceConfig: diff.toleranceConfig,
    checksums,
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

  const entries = [
    { kind: "pdf" as const, filename: checksums.pdf.filename, byteLength: pdfBuf.length, ...checksums.pdf, capturedAt: payload.generatedAt },
    { kind: "csv" as const, filename: checksums.csv.filename, byteLength: csvBuf.length, ...checksums.csv, capturedAt: payload.generatedAt },
    { kind: "json" as const, filename: checksums.json.filename, byteLength: jsonBuf.length, ...checksums.json, capturedAt: payload.generatedAt },
  ];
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

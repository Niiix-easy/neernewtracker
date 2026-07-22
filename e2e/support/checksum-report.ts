/**
 * Publica no relatório Playwright um resumo com checksums (MD5/SHA-256) de
 * cada arquivo baixado (PDF/CSV/JSON) para facilitar auditoria e reprodução.
 *
 * Duas superfícies:
 *   • `recordChecksum()` — acumula uma linha por download.
 *   • `attachChecksumReport()` — anexa ao TestInfo um `checksums.json` +
 *     `checksums.md` legível. Chame no final do teste (mesmo em sucesso).
 */
import type { TestInfo } from "@playwright/test";
import { createHash } from "node:crypto";

export interface ChecksumEntry {
  kind: "pdf" | "csv" | "json";
  filename: string;
  byteLength: number;
  md5: string;
  sha256: string;
  capturedAt: string;
}

export function computeChecksums(buffer: Buffer): { md5: string; sha256: string } {
  return {
    md5: createHash("md5").update(buffer).digest("hex"),
    sha256: createHash("sha256").update(buffer).digest("hex"),
  };
}

export function makeChecksumRecorder() {
  const entries: ChecksumEntry[] = [];
  return {
    record(kind: ChecksumEntry["kind"], filename: string, buffer: Buffer): ChecksumEntry {
      const { md5, sha256 } = computeChecksums(buffer);
      const entry: ChecksumEntry = {
        kind,
        filename,
        byteLength: buffer.length,
        md5,
        sha256,
        capturedAt: new Date().toISOString(),
      };
      entries.push(entry);
      return entry;
    },
    entries: () => entries.slice(),
  };
}

/** Anexa `checksums.json` + `checksums.md` legível ao TestInfo. */
export async function attachChecksumReport(
  testInfo: TestInfo,
  entries: ChecksumEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await testInfo.attach("checksums.json", {
    body: Buffer.from(JSON.stringify(entries, null, 2), "utf8"),
    contentType: "application/json",
  });
  const md = [
    "# Checksums dos downloads",
    "",
    "| Kind | Filename | Bytes | MD5 | SHA-256 |",
    "|------|----------|-------|-----|---------|",
    ...entries.map(
      (e) => `| ${e.kind} | ${e.filename} | ${e.byteLength} | \`${e.md5}\` | \`${e.sha256}\` |`,
    ),
    "",
    `_Capturado em ${new Date().toISOString()}._`,
    "",
  ].join("\n");
  await testInfo.attach("checksums.md", {
    body: Buffer.from(md, "utf8"),
    contentType: "text/markdown",
  });
}

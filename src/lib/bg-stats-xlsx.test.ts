import { describe, expect, it } from "vitest";
import {
  buildBgStatsXlsxBytes,
  bgCsvSignature,
  sha256Bytes,
  verifyDownloadedBytes,
  type BgExportJob,
} from "@/lib/background-export";

const jobs: BgExportJob[] = [
  { id: "j1", createdAt: 1, runAt: 1, filename: "a.csv", format: "csv", header: [], keys: [], rows: [], status: "done" },
  { id: "j2", createdAt: 2, runAt: 2, filename: "b.csv", format: "csv", header: [], keys: [], rows: [], status: "error", error: "boom" },
];

describe("export XLSX", () => {
  it("gera um arquivo XLSX válido (assinatura ZIP PK) com as abas do resumo", async () => {
    const bytes = await buildBgStatsXlsxBytes(jobs, { selectedPeriod: "all", includeJobIds: true });
    expect(bytes.length).toBeGreaterThan(100);
    expect(bytes[0]).toBe(0x50); // 'P'
    expect(bytes[1]).toBe(0x4b); // 'K'
  });

  it("verifica integridade binária por SHA-256", async () => {
    const bytes = await buildBgStatsXlsxBytes(jobs, { selectedPeriod: "7d" });
    const sha = await sha256Bytes(bytes);
    const blob = new Blob([bytes as unknown as BlobPart]);
    await expect(verifyDownloadedBytes(blob, sha)).resolves.toMatchObject({ status: "ok" });
    await expect(verifyDownloadedBytes(blob, "deadbeef")).resolves.toMatchObject({ status: "mismatch" });
  });

  it("separa checkpoints de CSV e XLSX na assinatura", () => {
    const base = { selectedPeriod: "7d" as const, includeJobIds: true };
    expect(bgCsvSignature({ ...base, fileFormat: "csv" })).not.toBe(
      bgCsvSignature({ ...base, fileFormat: "xlsx" }),
    );
  });
});

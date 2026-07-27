import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  downloadBgStatsCsv, sha256Hex, getBgCsvPartial, clearBgCsvPartial,
  type BgExportJob, type BgCsvTimelineEvent,
} from "./background-export";

function jobs(n: number): BgExportJob[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `job_${i}`,
    status: i % 3 === 0 ? "done" : i % 3 === 1 ? "error" : "canceled",
    createdAt: Date.now() - i * 1000,
    updatedAt: Date.now(),
    format: "csv",
    progress: 100,
  })) as unknown as BgExportJob[];
}

beforeEach(() => {
  clearBgCsvPartial();
  vi.stubGlobal("URL", { ...URL, createObjectURL: () => "blob:x", revokeObjectURL: () => {} });
});

describe("sha256Hex", () => {
  it("gera o hash conhecido de 'abc'", async () => {
    expect(await sha256Hex("abc")).toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
  it("gera hash estável de 64 hex para conteúdo CSV", async () => {
    const h = await sha256Hex("a,b\n1,2\n");
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    expect(h).toBe(await sha256Hex("a,b\n1,2\n"));
  });
});

describe("downloadBgStatsCsv — integridade, timeline e retomada", () => {
  it("retorna sha256, correlationId e linha do tempo completa", async () => {
    const events: BgCsvTimelineEvent[] = [];
    const res = await downloadBgStatsCsv(jobs(30), {
      selectedPeriod: "7d",
      includeJobIds: true,
      correlationId: "csv_test_1",
      onEvent: (e) => events.push(e),
    });
    expect(res.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(res.correlationId).toBe("csv_test_1");
    expect(res.resumed).toBe(false);
    expect(events[0].kind).toBe("iniciado");
    expect(events.at(-1)?.kind).toBe("finalizado");
    expect(events.some((e) => e.kind === "chunk" || e.kind === "processando")).toBe(true);
    expect(res.timeline.length).toBe(events.length);
  });

  it("salva checkpoint ao cancelar e permite retomar do último chunk", async () => {
    const ctrl = new AbortController();
    let seen = 0;
    await expect(
      downloadBgStatsCsv(jobs(600), {
        selectedPeriod: "30d",
        includeJobIds: true,
        signal: ctrl.signal,
        onProgress: () => {
          if (++seen === 2) ctrl.abort();
        },
      }),
    ).rejects.toThrow();

    const partial = getBgCsvPartial();
    expect(partial).not.toBeNull();
    expect(partial!.chunkIndex).toBeGreaterThan(0);
    expect(partial!.reason).toBe("cancelado");

    const res = await downloadBgStatsCsv(jobs(600), {
      selectedPeriod: "30d",
      includeJobIds: true,
      resume: true,
    });
    expect(res.resumed).toBe(true);
    expect(res.timeline[0].kind).toBe("retomado");
    expect(res.bytes).toBeGreaterThan(0);
    expect(getBgCsvPartial()).toBeNull();
  });

  it("não retoma quando os filtros mudaram (assinatura diferente)", async () => {
    const ctrl = new AbortController();
    let seen = 0;
    await expect(
      downloadBgStatsCsv(jobs(600), {
        selectedPeriod: "30d",
        includeJobIds: true,
        signal: ctrl.signal,
        onProgress: () => { if (++seen === 2) ctrl.abort(); },
      }),
    ).rejects.toThrow();
    expect(getBgCsvPartial()).not.toBeNull();

    const res = await downloadBgStatsCsv(jobs(600), { selectedPeriod: "7d", includeJobIds: false, resume: true });
    expect(res.resumed).toBe(false);
    expect(res.timeline[0].kind).toBe("iniciado");
  });
});

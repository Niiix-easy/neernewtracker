import { describe, it, expect } from "vitest";
import {
  Sha256Stream,
  computeExportEtag,
  sha256Hex,
  verifyExportParts,
  type ExportPart,
} from "@/lib/sha256-stream";

const part = (index: number, over: Partial<ExportPart> = {}): ExportPart => ({
  index,
  sha256: sha256Hex(`parte-${index}`),
  rows: 100,
  bytes: 1000,
  status: "completed",
  at: new Date(2026, 0, 1 + index).toISOString(),
  ...over,
});

async function webcrypto(text: string) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

describe("Sha256Stream", () => {
  it("bate com a Web Crypto para strings curtas e vazias", async () => {
    for (const s of ["", "a", "abc", "linha;valor\r\n"]) {
      expect(sha256Hex(s)).toBe(await webcrypto(s));
    }
  });

  it("bate com a Web Crypto em payload multi-bloco", async () => {
    const big = "correlation-id;outcome;error\r\n".repeat(5000);
    expect(sha256Hex(big)).toBe(await webcrypto(big));
  });

  it("é igual quando o conteúdo é dividido em chunks arbitrários", () => {
    const full = "x".repeat(1234) + "ç".repeat(77);
    const bytes = new TextEncoder().encode(full);
    const h = new Sha256Stream();
    for (let i = 0; i < bytes.length; i += 37) h.update(bytes.subarray(i, i + 37));
    expect(h.digestHex()).toBe(sha256Hex(full));
    expect(new Sha256Stream().update(bytes).bytes).toBe(bytes.byteLength);
  });
});

describe("integridade das partes do export", () => {
  it("aprova sequência completa e estável", () => {
    const parts = [part(0), part(1)];
    const v = verifyExportParts(parts, computeExportEtag(parts));
    expect(v).toMatchObject({ ok: true, reason: "ok", totalRows: 200, totalBytes: 2000 });
  });

  it("reprova buraco na sequência (retomada perdeu uma parte)", () => {
    expect(verifyExportParts([part(0), part(2)]).reason).toBe("sequencia_quebrada");
  });

  it("reprova parte duplicada (download repetido)", () => {
    expect(verifyExportParts([part(0), part(1), part(1)]).reason).toBe("parte_duplicada");
  });

  it("reprova parte ainda em execução ou sem hash", () => {
    expect(verifyExportParts([part(0), part(1, { status: "running" })]).reason).toBe("parte_incompleta");
    expect(verifyExportParts([part(0, { sha256: "" })]).reason).toBe("parte_incompleta");
  });

  it("reprova quando o etag esperado não confere", () => {
    expect(verifyExportParts([part(0)], 'W/"outro"').reason).toBe("hash_divergente");
  });

  it("etag muda se a ordem/conteúdo das partes mudar", () => {
    const a = computeExportEtag([part(0), part(1)]);
    const b = computeExportEtag([part(0), part(1, { rows: 101 })]);
    expect(a).not.toBe(b);
    // ordem de entrada não importa, o índice é a ordem canônica
    expect(computeExportEtag([part(1), part(0)])).toBe(a);
  });

  it("sem partes é inconsistente", () => {
    expect(verifyExportParts([]).reason).toBe("sem_partes");
  });
});

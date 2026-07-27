/**
 * Garante que a geração do CSV do resumo é realmente incremental:
 * escreve em múltiplos blocos, é preguiçosa (lazy) e nunca mantém o arquivo
 * inteiro em memória num único pedaço. Cobre também cancelamento e a
 * mensagem de erro com causa raiz.
 */
import { describe, it, expect, vi } from "vitest";
import {
  streamBgStatsCsv,
  buildBgStatsCsv,
  downloadBgStatsCsv,
  BgCsvExportError,
  BgCsvCanceledError,
  isBgCsvCanceled,
  describeRootCause,
  formatBytes,
  formatDuration,
  type BgExportJob,
} from "./background-export";

const DAY = 86_400_000;

/** Normaliza o timestamp `gerado_em`, que muda a cada geração. */
const norm = (s: string) => s.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<ts>");

/** Gera N jobs concluídos — o suficiente para atravessar vários blocos. */
function manyJobs(n: number): BgExportJob[] {
  return Array.from({ length: n }, (_, i) =>
    ({
      id: `j${i}`,
      status: i % 7 === 0 ? "error" : "done",
      filename: `j${i}.csv`,
      rows: [],
      total: 1,
      createdAt: Date.now() - (i % 3) * DAY,
      error: i % 7 === 0 ? "falhou" : undefined,
    }) as unknown as BgExportJob,
  );
}

describe("streaming do CSV do resumo", () => {
  const JOBS = manyJobs(1000);
  const OPTS = { selectedPeriod: "all" as const, includeJobIds: true };

  it("escreve em múltiplos chunks em vez de um único texto", () => {
    const chunks = [...streamBgStatsCsv(JOBS, OPTS)];
    // 1000 job_ids / 200 por bloco = pelo menos 5 blocos só de ids.
    expect(chunks.length).toBeGreaterThanOrEqual(8);
    expect(chunks.filter((c) => c.phase === "job_ids").length).toBeGreaterThanOrEqual(6);
  });

  it("nenhum chunk carrega o arquivo inteiro em memória", () => {
    const full = buildBgStatsCsv(JOBS, OPTS);
    const chunks = [...streamBgStatsCsv(JOBS, OPTS)];
    const maior = Math.max(...chunks.map((c) => c.text.length));
    // Cada bloco cobre no máximo 200 linhas: bem abaixo do arquivo completo.
    expect(maior).toBeLessThan(full.length / 3);
    expect(norm(chunks.map((c) => c.text).join(""))).toBe(norm(full));
  });

  it("é preguiçoso: consumir os primeiros chunks não gera o restante", () => {
    const gen = streamBgStatsCsv(JOBS, OPTS);
    const primeiro = gen.next().value!;
    const segundo = gen.next().value!;
    const parcial = primeiro.text.length + segundo.text.length;
    const full = buildBgStatsCsv(JOBS, OPTS);
    expect(parcial).toBeLessThan(full.length / 10);
    // Progresso ainda não chegou ao total → geração não foi concluída.
    expect(segundo.processed).toBeLessThan(segundo.total);
    gen.return?.(undefined as never);
  });

  it("mantém o pico de memória limitado ao maior bloco, não ao arquivo", () => {
    let pico = 0;
    let acumuladoDescartado = 0;
    for (const c of streamBgStatsCsv(JOBS, OPTS)) {
      pico = Math.max(pico, c.text.length); // simula gravar e descartar o bloco
      acumuladoDescartado += c.text.length;
    }
    expect(acumuladoDescartado).toBeGreaterThan(pico * 5);
  });

  it("cancelamento interrompe o download e não gera arquivo", async () => {
    const ctrl = new AbortController();
    ctrl.abort();
    const onProgress = vi.fn();
    await expect(
      downloadBgStatsCsv(JOBS, { ...OPTS, signal: ctrl.signal, onProgress }),
    ).rejects.toBeInstanceOf(BgCsvCanceledError);
    expect(onProgress).not.toHaveBeenCalled();
  });

  it("cancelamento no meio da geração é identificável e não retentável", async () => {
    const ctrl = new AbortController();
    try {
      await downloadBgStatsCsv(JOBS, {
        ...OPTS,
        signal: ctrl.signal,
        onProgress: ({ processed }) => { if (processed > 0) ctrl.abort(); },
      });
      throw new Error("deveria ter cancelado");
    } catch (e) {
      expect(isBgCsvCanceled(e)).toBe(true);
      expect((e as BgCsvCanceledError).stage).toMatch(/resumo|job_ids|arquivo/);
    }
  });

  it("erro traz causa raiz e quantidade de tentativas na mensagem", () => {
    const raiz = new Error("localStorage cheio");
    const meio = new Error("falha ao serializar", { cause: raiz });
    const err = new BgCsvExportError("job_ids", meio, 3);
    expect(err.detail).toBe("falha ao serializar");
    expect(err.rootCause).toBe("localStorage cheio");
    expect(err.chain).toEqual(["falha ao serializar", "localStorage cheio"]);
    expect(err.describe()).toContain("causa raiz: localStorage cheio");
    expect(err.describe()).toContain("3 tentativa(s)");
    expect(describeRootCause("texto simples").rootCause).toBe("texto simples");
  });

  it("resultado do download expõe duração e tamanho formatáveis", async () => {
    const res = await downloadBgStatsCsv(manyJobs(20), OPTS);
    expect(res.bytes).toBeGreaterThan(0);
    expect(res.durationMs).toBeGreaterThanOrEqual(0);
    expect(res.chunks).toBeGreaterThan(2);
    expect(formatBytes(res.bytes)).toMatch(/B|KB|MB/);
    expect(formatDuration(res.durationMs)).toMatch(/ms|s/);
    expect(formatBytes(2048)).toBe("2.0 KB");
    expect(formatDuration(1500)).toBe("1.5 s");
  });
});

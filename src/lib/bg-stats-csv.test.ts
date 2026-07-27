/**
 * Valida o CSV exportado do resumo por período do painel de exportações:
 * colunas `periodo_id`/`selecionado`, totais por status baseados nos jobs
 * filtrados atuais e a seção opcional de auditoria com os job_ids.
 */
import { describe, it, expect, vi } from "vitest";
import {
  buildBgStatsCsv,
  buildBgStatsSummaryRows,
  buildBgJobIdRows,
  streamBgStatsCsv,
  BgCsvExportError,
  logBgCsvExportAudit,
  listBgCsvExportAudit,
  clearBgCsvExportAudit,
  type BgExportJob,
} from "./background-export";


const DAY = 86_400_000;

function job(partial: Partial<BgExportJob> & { id: string; status: BgExportJob["status"]; ageDays: number }): BgExportJob {
  const { ageDays, ...rest } = partial;
  return {
    filename: `${partial.id}.csv`,
    rows: [],
    createdAt: Date.now() - ageDays * DAY,
    ...rest,
  } as BgExportJob;
}

const JOBS: BgExportJob[] = [
  job({ id: "j1", status: "done", ageDays: 0.1, total: 10 }),
  job({ id: "j2", status: "done", ageDays: 3, total: 5 }),
  job({ id: "j3", status: "error", ageDays: 0.2, error: "boom, com vírgula" }),
  job({ id: "j4", status: "canceled", ageDays: 10 }),
  job({ id: "j5", status: "running", ageDays: 40 }),
];

function parseHeader(csv: string): string[] {
  return csv.replace(/^\ufeff/, "").split("\n")[0].split(",");
}

function summaryRow(csv: string, periodId: string): string[] {
  const lines = csv.replace(/^\ufeff/, "").split("\n");
  const headers = lines[0].split(",");
  const idx = headers.indexOf("periodo_id");
  const line = lines.slice(1).find((l) => l.split(",")[idx] === periodId);
  expect(line, `linha do período ${periodId} ausente`).toBeTruthy();
  return line!.split(",");
}

describe("CSV do resumo por período", () => {
  it("inclui BOM, colunas periodo_id e selecionado, e uma linha por período", () => {
    const csv = buildBgStatsCsv(JOBS, { selectedPeriod: "7d" });
    expect(csv.startsWith("\ufeff")).toBe(true);
    const headers = parseHeader(csv);
    expect(headers).toContain("periodo_id");
    expect(headers).toContain("selecionado");
    expect(headers).toEqual(
      expect.arrayContaining(["total", "concluidos", "falhados", "cancelados", "escopo"]),
    );
    const rows = buildBgStatsSummaryRows(JOBS, { selectedPeriod: "7d" });
    expect(rows.map((r) => r.periodo_id)).toEqual(["1d", "7d", "30d", "all"]);
    expect(rows.filter((r) => r.selecionado === "sim").map((r) => r.periodo_id)).toEqual(["7d"]);
  });

  it("totaliza por status conforme o período de cada linha", () => {
    const csv = buildBgStatsCsv(JOBS, { selectedPeriod: "7d", scopeLabel: "sem filtros" });
    const headers = parseHeader(csv);
    const col = (row: string[], name: string) => Number(row[headers.indexOf(name)]);

    const d1 = summaryRow(csv, "1d");
    expect(col(d1, "total")).toBe(2);
    expect(col(d1, "concluidos")).toBe(1);
    expect(col(d1, "falhados")).toBe(1);
    expect(col(d1, "cancelados")).toBe(0);

    const d7 = summaryRow(csv, "7d");
    expect(col(d7, "total")).toBe(3);
    expect(col(d7, "concluidos")).toBe(2);

    const all = summaryRow(csv, "all");
    expect(col(all, "total")).toBe(5);
    expect(col(all, "cancelados")).toBe(1);
    expect(col(all, "taxa_sucesso_pct")).toBe(40);
  });

  it("reflete apenas os jobs filtrados atuais (ex.: somente falhados)", () => {
    const filtrados = JOBS.filter((j) => j.status === "error");
    const csv = buildBgStatsCsv(filtrados, { selectedPeriod: "1d", scopeLabel: "status=error" });
    const headers = parseHeader(csv);
    const row = summaryRow(csv, "1d");
    expect(Number(row[headers.indexOf("total")])).toBe(1);
    expect(Number(row[headers.indexOf("falhados")])).toBe(1);
    expect(Number(row[headers.indexOf("concluidos")])).toBe(0);
    expect(csv).toContain("status=error");
  });

  it("escapa valores com vírgula/aspas", () => {
    const csv = buildBgStatsCsv(JOBS, { selectedPeriod: "all", scopeLabel: 'busca="a,b"', includeJobIds: true });
    expect(csv).toContain('"busca=""a,b"""');
    expect(csv).toContain('"boom, com vírgula"');
  });

  it("omite a seção de job_ids por padrão e a inclui quando solicitado", () => {
    expect(buildBgStatsCsv(JOBS, { selectedPeriod: "all" })).not.toContain("# job_ids");

    const csv = buildBgStatsCsv(JOBS, {
      selectedPeriod: "7d",
      selectedStatus: "done",
      includeJobIds: true,
    });
    expect(csv).toContain("# job_ids (3)");
    expect(csv).toContain("periodo=7d status=done");
    const idsBlock = csv.split("# job_ids")[1];
    expect(idsBlock).toContain("job_id,status,periodo_id,filtro_status");
    expect(idsBlock).toContain("j1");
    expect(idsBlock).toContain("j3");
    expect(idsBlock).not.toContain("j5"); // fora do período de 7 dias
  });

  it("buildBgJobIdRows respeita período/status selecionados e ordena do mais recente", () => {
    const rows = buildBgJobIdRows(JOBS, { selectedPeriod: "1d", selectedStatus: "all" });
    expect(rows.map((r) => r.job_id)).toEqual(["j1", "j3"]);
    expect(rows.every((r) => r.periodo_id === "1d")).toBe(true);
    expect(rows.every((r) => r.filtro_status === "all")).toBe(true);
  });

  it("reporta progresso incremental das fases de geração", () => {
    const onProgress = vi.fn();
    buildBgStatsCsv(JOBS, { selectedPeriod: "all", includeJobIds: true, onProgress });
    const calls = onProgress.mock.calls.map((c) => c[0]);
    const phases = [...new Set(calls.map((c) => c.phase))];
    expect(phases).toEqual(["resumo", "job_ids", "arquivo"]);
    // 4 linhas de resumo + 5 job_ids
    expect(calls.at(-1)?.total).toBe(9);
    expect(calls.at(-1)?.processed).toBe(9);
    // Progresso nunca regride.
    const seq = calls.map((c) => c.processed);
    expect(seq).toEqual([...seq].sort((a, b) => a - b));
  });

  it("gera cabeçalho mínimo quando não há jobs no escopo", () => {
    const csv = buildBgStatsCsv([], { selectedPeriod: "all", includeJobIds: true });
    expect(parseHeader(csv)).toContain("periodo_id");
    expect(csv).toContain("# job_ids (0)");
    expect(Number(summaryRow(csv, "all")[parseHeader(csv).indexOf("total")])).toBe(0);
  });

  it("streaming produz o mesmo conteúdo em blocos e não materializa o CSV inteiro", () => {
    const opts = { selectedPeriod: "all" as const, includeJobIds: true };
    const chunks = [...streamBgStatsCsv(JOBS, opts)];
    expect(chunks.length).toBeGreaterThan(2);
    const norm = (t: string) => t.replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "<ts>");
    expect(norm(chunks.map((c) => c.text).join(""))).toBe(norm(buildBgStatsCsv(JOBS, opts)));
    expect(chunks.at(-1)?.phase).toBe("arquivo");
  });

  it("erros de geração viram BgCsvExportError com a etapa identificada", () => {
    const quebrado = [{ ...JOBS[0], get createdAt(): number { throw new Error("storage corrompido"); } }];
    try {
      buildBgStatsCsv(quebrado as never, { selectedPeriod: "1d" });
      throw new Error("deveria ter lançado");
    } catch (e) {
      expect(e).toBeInstanceOf(BgCsvExportError);
      expect((e as BgCsvExportError).stage).toBe("resumo");
      expect((e as BgCsvExportError).detail).toBe("storage corrompido");
      expect((e as BgCsvExportError).message).toContain("Calculando totais por status");
    }
  });

  it("registra a trilha de auditoria do export com filtros e contagens", () => {
    clearBgCsvExportAudit();
    logBgCsvExportAudit({
      correlationId: "exp_abc",
      route: "/planos/pix",
      periodoId: "7d",
      statusFiltro: "error",
      escopo: "status=error",
      jobs: 2,
      jobIds: 2,
      incluiJobIds: true,
      status: "success",
      attempts: 1,
      filename: "resumo.csv",
      bytes: 120,
    });
    const [entry] = listBgCsvExportAudit();
    expect(entry).toMatchObject({
      correlationId: "exp_abc", periodoId: "7d", statusFiltro: "error",
      jobs: 2, jobIds: 2, incluiJobIds: true, status: "success",
    });
    expect(entry.at).toBeGreaterThan(0);
    clearBgCsvExportAudit();
    expect(listBgCsvExportAudit()).toHaveLength(0);
  });
});


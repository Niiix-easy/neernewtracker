import { describe, it, expect } from "vitest";
import {
  selectAttempt, buildOverviewRows, buildExportAuditReportHtml, buildExportAuditCsv,
  issueReportDownloadLink, assertReportDownloadLink, revokeReportDownloadLink,
  pruneReportDownloadLinks, reportFilename, ReportLinkError,
  type ExportAuditReportInput,
} from "@/lib/export-audit-report";
import type { BgCsvAuditEntry } from "@/lib/background-export";

function entry(over: Partial<BgCsvAuditEntry> = {}): BgCsvAuditEntry {
  return {
    at: 1_700_000_000_000,
    correlationId: "csv_abc",
    route: "/admin",
    periodoId: "30d" as BgCsvAuditEntry["periodoId"],
    statusFiltro: "all",
    escopo: "todos",
    jobs: 3,
    jobIds: 3,
    incluiJobIds: true,
    status: "success",
    attempts: 1,
    bytes: 2048,
    durationMs: 1500,
    sha256: "a".repeat(64),
    formato: "csv",
    ...over,
  };
}

function input(over: Partial<ExportAuditReportInput> = {}): ExportAuditReportInput {
  return {
    correlationId: "csv_abc",
    entries: [entry(), entry({ at: 1_700_000_100_000, correlationId: "csv_abc~r1", status: "error", error: "boom" })],
    timeline: [{ at: 1_700_000_000_500, kind: "iniciado", label: "Iniciado", detail: "start" }],
    jobRecords: [{ job_id: "j1", job_status: "success", attempts: 1, error_message: null, job_started_at: null, job_finished_at: null }],
    ...over,
  };
}

describe("resumo do relatório", () => {
  it("inclui formato, filtros, duração, tamanho e SHA-256", () => {
    const rows = buildOverviewRows(input({ filters: { periodo_id: "30d", jobs: 3 } }));
    const map = Object.fromEntries(rows.map((r) => [r[0], r[1]]));
    expect(map["Formato"]).toBe("CSV");
    expect(map["Filtros usados"]).toContain("periodo_id=30d");
    expect(map["Duração total"]).toBeTruthy();
    expect(map["Tamanho"]).toBe("2.0 KB");
    expect(map["SHA-256"]).toBe("a".repeat(64));
  });

  it("aparece antes da seção detalhada no HTML", () => {
    const html = buildExportAuditReportHtml(input());
    expect(html.indexOf("Resumo do export")).toBeLessThan(html.indexOf("Execuções"));
    expect(html).toContain("csv_abc");
  });
});

describe("relatório por tentativa", () => {
  it("restringe às entradas da tentativa e gera sufixo no arquivo", () => {
    const scoped = selectAttempt(input(), 2);
    expect(scoped.entries).toHaveLength(1);
    expect(scoped.entries[0].status).toBe("error");
    expect(scoped.attemptIndex).toBe(2);
    expect(reportFilename(scoped.correlationId, "html", scoped.attemptIndex))
      .toBe("auditoria-export-csv_abc-tentativa-2.html");
  });

  it("falha para tentativa inexistente", () => {
    expect(() => selectAttempt(input(), 9)).toThrow();
  });
});

describe("auditoria em CSV", () => {
  it("contém as quatro seções", () => {
    const csv = buildExportAuditCsv(input());
    expect(csv).toContain("resumo,Campo,Valor");
    expect(csv).toContain("execucoes,Quando");
    expect(csv).toContain("timeline,Quando");
    expect(csv).toContain("job_ids,job_id");
    expect(csv).toContain("j1");
  });
});

describe("link de download validado", () => {
  it("aceita o correlation id correto dentro da validade", () => {
    const link = issueReportDownloadLink("csv_abc", { ttlSeconds: 60, now: 1000 });
    expect(assertReportDownloadLink(link.token, "csv_abc", 2000).correlationId).toBe("csv_abc");
    revokeReportDownloadLink(link.token);
  });

  it("rejeita correlação diferente", () => {
    const link = issueReportDownloadLink("csv_abc", { ttlSeconds: 60, now: 1000 });
    try {
      assertReportDownloadLink(link.token, "csv_outro", 2000);
      throw new Error("deveria falhar");
    } catch (e) {
      expect(e).toBeInstanceOf(ReportLinkError);
      expect((e as ReportLinkError).reason).toBe("correlacao_invalida");
    }
  });

  it("expira após o tempo configurado", () => {
    const link = issueReportDownloadLink("csv_abc", { ttlSeconds: 30, now: 1000 });
    expect(() => assertReportDownloadLink(link.token, "csv_abc", 1000 + 31_000)).toThrow(ReportLinkError);
    expect(() => assertReportDownloadLink(link.token, "csv_abc", 1000 + 31_000)).toThrow(/inválido|expirado/);
  });

  it("remove links expirados no prune", () => {
    const link = issueReportDownloadLink("csv_abc", { ttlSeconds: 1, now: 1000 });
    expect(pruneReportDownloadLinks(1000 + 5000)).toBeGreaterThanOrEqual(1);
    expect(() => assertReportDownloadLink(link.token, "csv_abc")).toThrow(ReportLinkError);
  });
});

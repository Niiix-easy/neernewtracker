import { describe, it, expect } from "vitest";
import {
  buildConsolidated,
  paginateConsolidated,
  buildConsolidatedCsv,
  buildConsolidatedJson,
  consolidatedFileName,
  consolidatedSchemaInfo,
  isSchemaCompatible,
  CONSOLIDATED_SCHEMA_VERSION,
  inPeriod,
  CONSOLIDATED_HEADERS,
  type DecisionRef,
} from "./security-consolidated-export";
import type { DiffRow } from "./security-scan-history";

const diff: DiffRow[] = [
  {
    internal_id: "a",
    change: "added",
    before_severity: null,
    after_severity: "error",
    before_status: null,
    after_status: "open",
    finding_name: "Falha A",
  },
  {
    internal_id: "b",
    change: "unchanged",
    before_severity: "warn",
    after_severity: "warn",
    before_status: "open",
    after_status: "open",
    finding_name: "Falha B",
  },
];

const decisions: DecisionRef[] = [
  {
    internal_id: "a",
    decision: "accepted",
    rationale: "risco aceito com mitigação",
    note: "revisar no próximo trimestre",
    decided_at: "2026-07-20T10:00:00Z",
    decided_by: "admin",
  },
  {
    internal_id: "c",
    decision: "revoked",
    rationale: "voltou a valer",
    decided_at: "2026-06-01T10:00:00Z",
  },
];

describe("security-consolidated-export", () => {
  it("filtra por período", () => {
    expect(inPeriod("2026-07-20T00:00:00Z", { from: "2026-07-01", to: "2026-07-31" })).toBe(true);
    expect(inPeriod("2026-05-20T00:00:00Z", { from: "2026-07-01" })).toBe(false);
  });

  it("junta diff, decisão, rationale e nota por internal_id", () => {
    const rows = buildConsolidated({ diff, decisions, period: { from: "2026-07-01" } });
    expect(rows.map((r) => r.internal_id)).toEqual(["a"]);
    expect(rows[0].decision).toBe("accepted");
    expect(rows[0].note).toBe("revisar no próximo trimestre");
    expect(rows[0].change).toBe("added");
  });

  it("inclui linhas sem alteração quando pedido", () => {
    const rows = buildConsolidated({ diff, decisions, includeUnchanged: true });
    expect(rows.map((r) => r.internal_id)).toEqual(["a", "b", "c"]);
    expect(rows.find((r) => r.internal_id === "c")!.change).toBe("no_diff");
  });

  it("pagina e gera CSV com cabeçalho só na primeira página", () => {
    const rows = buildConsolidated({ diff, decisions, includeUnchanged: true });
    const p1 = paginateConsolidated(rows, 1, 2);
    expect(p1.totalPages).toBe(2);
    expect(p1.hasMore).toBe(true);
    const csv1 = buildConsolidatedCsv(p1);
    expect(csv1.split("\n")[0]).toBe(CONSOLIDATED_HEADERS.join(","));
    const csv2 = buildConsolidatedCsv(paginateConsolidated(rows, 2, 2));
    expect(csv2.startsWith("internal_id")).toBe(false);
  });

  it("escapa vírgulas e aspas no CSV", () => {
    const rows = buildConsolidated({
      diff: [],
      decisions: [{ internal_id: "x", decision: "accepted", rationale: 'tem, vírgula e "aspas"' }],
    });
    const csv = buildConsolidatedCsv(paginateConsolidated(rows, 1, 10));
    expect(csv).toContain('"tem, vírgula e ""aspas"""');
  });

  it("gera JSON com metadados e nome de arquivo por período", () => {
    const page = paginateConsolidated(buildConsolidated({ diff, decisions }), 1, 10);
    const json = buildConsolidatedJson(page, { correlationId: "sec-1", period: { from: "2026-07-01" } });
    expect(json.correlation_id).toBe("sec-1");
    expect(json.total_rows).toBe(page.totalRows);
    expect(consolidatedFileName({ from: "2026-07-01", to: "2026-07-31" }, "csv")).toBe(
      "security-consolidado_2026-07-01_a_2026-07-31.csv",
    );
  });

  it("versiona o schema no CSV, no JSON e nas linhas", () => {
    const rows = buildConsolidated({ diff, decisions });
    expect(rows[0].schema_version).toBe(CONSOLIDATED_SCHEMA_VERSION);
    const page = paginateConsolidated(rows, 1, 10);
    expect(buildConsolidatedCsv(page).split("\n")[0].startsWith("schema_version")).toBe(true);
    const json = buildConsolidatedJson(page, { correlationId: "sec-1" });
    expect(json.schema_version).toBe(CONSOLIDATED_SCHEMA_VERSION);
    expect(json.schema.columns).toContain("rationale");
    expect(isSchemaCompatible(1)).toBe(true);
    expect(isSchemaCompatible(99)).toBe(false);
    expect(consolidatedSchemaInfo().schema_version).toBe(CONSOLIDATED_SCHEMA_VERSION);
  });
});

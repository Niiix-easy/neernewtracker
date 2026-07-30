import { describe, expect, it } from "vitest";
import {
  applyExportFilter,
  buildPageCsv,
  buildPageJson,
  buildPagedCsv,
  clampPageSize,
  EXPORT_CSV_HEADER,
  pagedFilename,
  paginate,
  type ExportableFinding,
} from "./security-export-paging";

const rows: ExportableFinding[] = [
  { internal_id: "c_info", scanner_name: "s", finding_name: "C", severity: "info", status: "open", accepted: false },
  { internal_id: "a_err", scanner_name: "s", finding_name: "A", severity: "error", status: "open", accepted: false },
  { internal_id: "b_warn", scanner_name: "s", finding_name: "B", severity: "warn", status: "open", accepted: true },
];

describe("security-export-paging", () => {
  it("limita o tamanho da página", () => {
    expect(clampPageSize(undefined)).toBe(200);
    expect(clampPageSize(0)).toBe(200);
    expect(clampPageSize(99999)).toBe(1000);
    expect(clampPageSize(50)).toBe(50);
  });

  it("filtra por internal_ids e severidade e ordena por gravidade", () => {
    expect(applyExportFilter(rows, {})[0].internal_id).toBe("a_err");
    expect(applyExportFilter(rows, { severities: ["warn"] })).toHaveLength(1);
    expect(applyExportFilter(rows, { internalIds: ["c_info", "a_err"] })).toHaveLength(2);
  });

  it("pagina com metadados coerentes", () => {
    const p = paginate(rows, 2, 2);
    expect(p.page).toBe(2);
    expect(p.pageCount).toBe(2);
    expect(p.rows).toHaveLength(1);
    expect(p.hasNext).toBe(false);
    expect(paginate(rows, 99, 2).page).toBe(2);
  });

  it("inclui cabeçalho só na primeira página", () => {
    const sorted = applyExportFilter(rows, {});
    expect(buildPageCsv(paginate(sorted, 1, 2))).toContain(EXPORT_CSV_HEADER);
    expect(buildPageCsv(paginate(sorted, 2, 2))).not.toContain(EXPORT_CSV_HEADER);
  });

  it("gera CSV consolidado sem repetir cabeçalho", () => {
    const out = buildPagedCsv(rows, { pageSize: 1 });
    expect(out.pages).toBe(3);
    expect(out.total).toBe(3);
    expect(out.content.split("\n").filter((l) => l === EXPORT_CSV_HEADER)).toHaveLength(1);
    expect(out.content.split("\n")).toHaveLength(4);
  });

  it("gera JSON com paginação e filtro", () => {
    const json = buildPageJson(paginate(rows, 1, 2), { filter: { severities: ["error"] }, correlationId: "cid" });
    expect(json.pagination.page_count).toBe(2);
    expect(json.filter.severities).toEqual(["error"]);
    expect(json.correlation_id).toBe("cid");
  });

  it("nomeia arquivos por página", () => {
    expect(pagedFilename("csv", 2, new Date("2026-07-30T00:00:00Z"))).toContain("p002");
  });
});

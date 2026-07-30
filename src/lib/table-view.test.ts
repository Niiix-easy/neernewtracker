import { describe, expect, it } from "vitest";
import {
  applyTableView,
  compareValues,
  nextSort,
  normalizePageSize,
  rangeLabel,
} from "@/lib/table-view";

type Row = { id: string; status: string; size: number; started_at: string; correlation_id: string };

const rows: Row[] = [
  { id: "1", status: "error", size: 300, started_at: "2026-07-01T10:00:00Z", correlation_id: "ret-cron-aaa" },
  { id: "2", status: "success", size: 100, started_at: "2026-07-03T10:00:00Z", correlation_id: "ret-manual-bbb" },
  { id: "3", status: "partial", size: 200, started_at: "2026-07-02T10:00:00Z", correlation_id: "ret-cron-ccc" },
];

describe("table-view", () => {
  it("pagina com clamp e rótulo de intervalo", () => {
    const v = applyTableView(rows, { page: 9, pageSize: 2 });
    expect(v.page).toBe(2);
    expect(v.pageCount).toBe(2);
    expect(v.rows).toHaveLength(1);
    expect(rangeLabel(v)).toBe("3–3 de 3");
  });

  it("busca por correlation id", () => {
    const v = applyTableView(rows, { search: "cron", searchFields: ["correlation_id"], pageSize: 10 });
    expect(v.filtered).toBe(2);
    expect(rangeLabel(v)).toContain("filtrados de 3");
  });

  it("ordena por status e por tamanho", () => {
    const byStatus = applyTableView(rows, { sortKey: "status", sortDir: "asc", pageSize: 10 });
    expect(byStatus.rows.map((r) => r.status)).toEqual(["error", "partial", "success"]);
    const bySize = applyTableView(rows, { sortKey: "size", sortDir: "desc", pageSize: 10 });
    expect(bySize.rows.map((r) => r.size)).toEqual([300, 200, 100]);
  });

  it("ordena datas ISO cronologicamente", () => {
    const v = applyTableView(rows, { sortKey: "started_at", sortDir: "asc", pageSize: 10 });
    expect(v.rows.map((r) => r.id)).toEqual(["1", "3", "2"]);
  });

  it("empurra vazios para o fim e alterna a direção", () => {
    expect(compareValues(null, 5)).toBeGreaterThan(0);
    expect(nextSort({ key: "status", dir: "desc" }, "status")).toEqual({ key: "status", dir: "asc" });
    expect(nextSort({ key: null, dir: "asc" }, "size")).toEqual({ key: "size", dir: "desc" });
  });

  it("normaliza tamanhos de página inválidos", () => {
    expect(normalizePageSize(999)).toBe(25);
    expect(normalizePageSize(50)).toBe(50);
  });

  it("tolera entrada nula", () => {
    const v = applyTableView(null);
    expect(v).toMatchObject({ total: 0, filtered: 0, pageCount: 1 });
    expect(rangeLabel(v)).toBe("Nenhum registro");
  });
});

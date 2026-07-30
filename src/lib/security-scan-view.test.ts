import { describe, expect, it } from "vitest";
import {
  buildScanCsv,
  buildScanJson,
  buildScanView,
  filterByInternalIds,
  parseInternalIds,
  remainingFindings,
  scanFilename,
  severityCounts,
} from "@/lib/security-scan-view";

const rows = [
  {
    scanner_name: "agent_security",
    internal_id: "a_finding",
    finding_name: "A",
    severity: "error",
    status: "open",
    handled_at: "2026-07-01T00:00:00Z",
  },
  {
    scanner_name: "agent_security",
    internal_id: "a_finding",
    finding_name: "A",
    severity: "warn",
    status: "open",
    handled_at: "2026-07-10T00:00:00Z",
  },
  {
    scanner_name: "agent_security",
    internal_id: "b_finding",
    severity: "critical",
    status: "fixed",
    handled_at: "2026-07-05T00:00:00Z",
  },
  {
    scanner_name: "agent_security",
    internal_id: "c_finding",
    severity: "info",
    status: "open",
    handled_at: "2026-07-06T00:00:00Z",
  },
];

describe("security-scan-view", () => {
  it("mantém apenas o registro mais recente por internal_id", () => {
    const view = buildScanView(rows);
    expect(view).toHaveLength(3);
    expect(view.find((v) => v.internal_id === "a_finding")?.severity).toBe("warn");
  });

  it("ordena por severidade", () => {
    expect(buildScanView(rows).map((v) => v.internal_id)).toEqual([
      "b_finding",
      "a_finding",
      "c_finding",
    ]);
  });

  it("marca achados com exceção ativa como aceitos", () => {
    const view = buildScanView(rows, [
      {
        scanner_name: "agent_security",
        internal_id: "c_finding",
        rationale: "intencional",
        decided_by: "u1",
        decided_at: "2026-07-07T00:00:00Z",
      },
    ]);
    const c = view.find((v) => v.internal_id === "c_finding")!;
    expect(c.accepted).toBe(true);
    expect(c.accepted_rationale).toBe("intencional");
    expect(remainingFindings(view).map((v) => v.internal_id)).toEqual(["a_finding"]);
  });

  it("filtra por internal_ids e conta severidades", () => {
    const view = buildScanView(rows);
    expect(filterByInternalIds(view, ["c_finding"]).map((v) => v.internal_id)).toEqual([
      "c_finding",
    ]);
    expect(filterByInternalIds(view, [])).toHaveLength(3);
    expect(severityCounts(view)).toEqual({ critical: 1, warn: 1, info: 1 });
  });

  it("parseia internal_ids de texto livre sem duplicar", () => {
    expect(parseInternalIds("a, b\n c ,a")).toEqual(["a", "b", "c"]);
    expect(parseInternalIds("")).toEqual([]);
  });

  it("gera CSV com cabeçalho e neutraliza fórmulas", () => {
    const csv = buildScanCsv(
      buildScanView([
        {
          scanner_name: "s",
          internal_id: "=cmd",
          severity: "warn",
          status: "open",
          handled_at: "2026-07-01T00:00:00Z",
        },
      ]),
    );
    expect(csv.split("\n")[0]).toContain("internal_id,scanner_name");
    expect(csv).toContain("'=cmd");
  });

  it("gera JSON com resumo e filtro", () => {
    const json = buildScanJson({
      views: buildScanView(rows),
      correlationId: "sec-1",
      filter: ["a_finding"],
      generatedAt: "2026-07-30T00:00:00Z",
    });
    expect(json.total).toBe(3);
    expect(json.remaining).toBe(2);
    expect(json.correlation_id).toBe("sec-1");
    expect(json.internal_ids_filter).toEqual(["a_finding"]);
  });

  it("nomeia arquivos com timestamp", () => {
    expect(scanFilename("csv", new Date("2026-07-30T10:00:00Z"))).toMatch(
      /^security-scan-2026-07-30T10-00-00\.csv$/,
    );
  });
});

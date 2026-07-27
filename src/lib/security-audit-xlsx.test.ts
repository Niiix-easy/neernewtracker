import { describe, it, expect } from "vitest";
import {
  buildSecuritySheets,
  evidencesFor,
  filterFindings,
  securityReportFilename,
  type SecurityFindingRow,
} from "@/lib/security-audit-xlsx";

const rows: SecurityFindingRow[] = [
  {
    internal_id: "pixel_events_realtime_no_select_policy",
    status: "fixed",
    severity: "error",
    handled_at: "2026-07-20T10:00:00.000Z",
    correlation_id: "sec-001",
  },
  {
    internal_id: "outro_finding",
    status: "open",
    severity: "warn",
    handled_at: "2026-07-21T10:00:00.000Z",
    correlation_id: "sec-002",
  },
];

describe("relatório XLSX de segurança", () => {
  it("filtra por internal_id ou correlation_id", () => {
    expect(filterFindings(rows, "pixel_events")).toHaveLength(1);
    expect(filterFindings(rows, "sec-002")[0].internal_id).toBe("outro_finding");
    expect(filterFindings(rows)).toHaveLength(2);
  });

  it("inclui evidências (políticas/trechos) para internal_ids conhecidos", () => {
    const ev = evidencesFor("referral_invites_no_public_select_gap");
    expect(ev).toHaveLength(1);
    expect(ev[0].detail).toContain("service_role");
  });

  it("monta as três abas com timestamps de verificação", () => {
    const out = buildSecuritySheets({ rows, generatedAt: Date.parse("2026-07-27T00:00:00.000Z") });
    expect(out.findings).toHaveLength(2);
    expect(out.evidences).toHaveLength(1);
    expect(out.audit[0].verificado_em).toBe("2026-07-20T10:00:00.000Z");
    expect(out.audit[0].correlation_id).toBe("sec-001");
  });

  it("nome do arquivo carrega o filtro aplicado", () => {
    const name = securityReportFilename("sec-001", Date.parse("2026-07-27T00:00:00.000Z"));
    expect(name.startsWith("seguranca-auditoria-sec-001-")).toBe(true);
    expect(name.endsWith(".xlsx")).toBe(true);
  });
});

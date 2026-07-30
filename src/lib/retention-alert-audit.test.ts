import { describe, expect, it } from "vitest";
import {
  AUDIT_CSV_COLUMNS,
  auditActionLabel,
  auditActionTone,
  auditFilename,
  flattenAudit,
  summarizeAudit,
  type RetentionAuditRow,
} from "@/lib/retention-alert-audit";

const rows: RetentionAuditRow[] = [
  {
    id: "a",
    actor_id: "u1",
    actor_email: "admin@empresa.com",
    action: "alert_simulation_send",
    correlation_id: "ret-sim-1",
    channel: "slack",
    target_ids: [],
    details: "simulação error",
    created_at: "2026-07-30T10:00:00Z",
  },
  {
    id: "b",
    actor_id: "u1",
    actor_email: "admin@empresa.com",
    action: "retry_now",
    correlation_id: "ret-sim-1",
    channel: "internal",
    target_ids: ["q1", "q2"],
    details: null,
    created_at: "2026-07-30T11:00:00Z",
  },
  {
    id: "c",
    actor_id: "u2",
    actor_email: null,
    action: "export_download",
    correlation_id: "ret-exp-9",
    channel: null,
    target_ids: ["job-1"],
    details: "csv",
    created_at: "2026-07-30T09:00:00Z",
  },
];

describe("retention-alert-audit", () => {
  it("rotula e colore ações", () => {
    expect(auditActionLabel("retry_cancel")).toBe("Retentativa cancelada");
    expect(auditActionLabel("desconhecida")).toBe("desconhecida");
    expect(auditActionTone("retry_cancel")).toBe("destructive");
    expect(auditActionTone("export_download")).toBe("outline");
  });

  it("resume por ação, autores e correlation ids", () => {
    const s = summarizeAudit(rows);
    expect(s.total).toBe(3);
    expect(s.actors).toBe(2);
    expect(s.correlations).toBe(2);
    expect(s.lastAt).toBe("2026-07-30T11:00:00Z");
    expect(s.byAction.map((a) => a.action).sort()).toEqual([
      "alert_simulation_send",
      "export_download",
      "retry_now",
    ]);
  });

  it("achata linhas para busca e export", () => {
    const flat = flattenAudit(rows);
    expect(flat[1].alvos).toBe("q1 q2");
    expect(flat[2].autor).toBe("u2");
    expect(flat[0].acao).toBe("Simulação (envio)");
    expect(AUDIT_CSV_COLUMNS.map((c) => c.key)).toContain("correlation_id");
  });

  it("nomeia o arquivo com timestamp", () => {
    expect(auditFilename("json", new Date("2026-07-30T20:01:02Z"))).toBe(
      "retention-alert-audit-2026-07-30-20-01-02.json",
    );
  });

  it("tolera entrada vazia", () => {
    expect(summarizeAudit(null).total).toBe(0);
    expect(flattenAudit(undefined)).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  buildDiffCsv,
  buildDiffJson,
  diffFilename,
  fixedInternalIds,
  severityChanges,
  toDiffExportRows,
  type DiffEntryLike,
} from "@/lib/security-diff-export";

const entries: DiffEntryLike[] = [
  {
    internal_id: "accounts_no_insert_ownership_check_gap",
    scanner_name: "agent_security",
    before: { status: "open", severity: "error" },
    after: { status: "fixed", severity: "error" },
    change: "fixed",
  },
  {
    internal_id: "webhook_notifications_sent_realtime_no_select_policy",
    scanner_name: "agent_security",
    before: { status: "open", severity: "error" },
    after: { status: "ignored", severity: "warn" },
    change: "ignored",
  },
  {
    internal_id: "=cmd_injection_probe",
    scanner_name: "agent_security",
    before: null,
    after: { status: "open", severity: "critical" },
    change: "new",
  },
];

describe("security-diff-export", () => {
  it("lista os internal_ids corrigidos", () => {
    expect(fixedInternalIds(entries)).toEqual(["accounts_no_insert_ownership_check_gap"]);
  });

  it("detecta mudanças de severidade", () => {
    expect(severityChanges(entries)).toEqual([
      { internal_id: "webhook_notifications_sent_realtime_no_select_policy", from: "error", to: "warn" },
      { internal_id: "=cmd_injection_probe", from: "—", to: "critical" },
    ]);
  });

  it("marca colunas de mudança nas linhas achatadas", () => {
    const rows = toDiffExportRows(entries);
    expect(rows[0]).toMatchObject({ status_mudou: "sim", severidade_mudou: "no" });
    expect(rows[1]).toMatchObject({ status_mudou: "sim", severidade_mudou: "sim" });
  });

  it("gera CSV com cabeçalho e neutraliza fórmula", () => {
    const csv = buildDiffCsv(entries);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe(
      "internal_id,scanner_name,status_antes,status_depois,severidade_antes,severidade_depois,mudanca,status_mudou,severidade_mudou",
    );
    expect(lines).toHaveLength(4);
    expect(lines[3]).toContain("'=cmd_injection_probe");
  });

  it("gera JSON com resumo e correlation id", () => {
    const json = buildDiffJson(
      { entries, allowlist: ["a", "b"], missing: ["b"], summary: { fixed: 1 }, correlationId: "sec-1" },
      new Date("2026-07-30T20:00:00Z"),
    );
    expect(json.correlation_id).toBe("sec-1");
    expect(json.fixed_internal_ids).toHaveLength(1);
    expect(json.severity_changes).toHaveLength(2);
    expect(json.generated_at).toBe("2026-07-30T20:00:00.000Z");
  });

  it("nomeia arquivos com timestamp", () => {
    expect(diffFilename("csv", new Date("2026-07-30T20:01:02Z"))).toBe("security-diff-2026-07-30-20-01-02.csv");
  });

  it("tolera entrada vazia", () => {
    expect(buildDiffCsv(null).trim().split("\n")).toHaveLength(1);
    expect(fixedInternalIds(undefined)).toEqual([]);
  });
});

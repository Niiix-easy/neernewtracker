import { describe, expect, it } from "vitest";
import {
  auditFilename,
  buildAuditCsv,
  buildAuditJson,
  buildSecurityAuditRecord,
  buildSecurityCorrelationId,
  filterAuditEntries,
  normalizeAuditRows,
  SECURITY_AUDIT_ROUTE,
} from "@/lib/security-action-audit";

const raw = [
  {
    id: "1",
    action: "finding_accepted",
    actor_email: "admin@x.com",
    route: SECURITY_AUDIT_ROUTE,
    target: "secact-1",
    details: "aceito",
    payload: { correlation_id: "secact-1", internal_ids: ["a_finding"] },
    created_at: "2026-07-20T10:00:00Z",
  },
  {
    id: "2",
    action: "rescan_triggered",
    actor_id: "u2",
    route: SECURITY_AUDIT_ROUTE,
    target: "secact-2",
    details: "re-scan",
    payload: { correlation_id: "secact-2", internal_ids: [] },
    created_at: "2026-07-25T10:00:00Z",
  },
];

describe("security-action-audit", () => {
  it("monta o registro com rota, correlação e internal_ids únicos", () => {
    const rec = buildSecurityAuditRecord({
      action: "finding_accepted",
      correlationId: "secact-9",
      internalIds: ["x", "x", "y"],
      details: "d",
      actorId: "u1",
    });
    expect(rec.route).toBe(SECURITY_AUDIT_ROUTE);
    expect(rec.target).toBe("secact-9");
    expect(rec.payload.internal_ids).toEqual(["x", "y"]);
    expect(rec.payload.internal_ids_count).toBe(2);
  });

  it("gera correlation ids únicos", () => {
    const a = buildSecurityCorrelationId("secact", 1, 0.1);
    const b = buildSecurityCorrelationId("secact", 2, 0.9);
    expect(a).not.toBe(b);
    expect(a.startsWith("secact-")).toBe(true);
  });

  it("normaliza linhas cruas", () => {
    const entries = normalizeAuditRows(raw);
    expect(entries[0].actor).toBe("admin@x.com");
    expect(entries[1].actor).toBe("u2");
    expect(entries[0].internal_ids).toEqual(["a_finding"]);
  });

  it("filtra por internal_id, ação, correlação e período", () => {
    const entries = normalizeAuditRows(raw);
    expect(filterAuditEntries(entries, { internalIds: ["a_finding"] })).toHaveLength(1);
    expect(filterAuditEntries(entries, { action: "rescan_triggered" })).toHaveLength(1);
    expect(filterAuditEntries(entries, { action: "all" })).toHaveLength(2);
    expect(filterAuditEntries(entries, { correlationId: "secact-2" })).toHaveLength(1);
    expect(
      filterAuditEntries(entries, { from: "2026-07-22T00:00:00Z" }).map((e) => e.id),
    ).toEqual(["2"]);
  });

  it("exporta CSV e JSON com timestamps, usuário, correlação e ação", () => {
    const entries = normalizeAuditRows(raw);
    const csv = buildAuditCsv(entries);
    expect(csv.split("\n")[0]).toBe(
      "created_at,action,actor,correlation_id,internal_ids,details",
    );
    expect(csv).toContain("admin@x.com");
    const json = buildAuditJson({ entries, filter: ["a_finding"], correlationId: "c1" });
    expect(json.total).toBe(2);
    expect(json.internal_ids_filter).toEqual(["a_finding"]);
    expect(auditFilename("json", new Date("2026-07-30T10:00:00Z"))).toContain(
      "security-audit-trail-2026-07-30T10-00-00.json",
    );
  });
});

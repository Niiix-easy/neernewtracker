/**
 * E2E (nível de fluxo) da exportação XLSX de segurança.
 *
 * Simula o clique em "Confirmar e exportar" com um `logSensitiveActionCloud`
 * falso, exatamente como a página faz, e valida que a auditoria recebeu:
 * quem exportou (actor + IP/user agent anexados no servidor), o timestamp,
 * os internal_ids e o correlation_id da exportação.
 */
import { describe, it, expect, vi } from "vitest";
import {
  buildSecurityExportAuditEntry,
  buildSecurityExportCorrelationId,
  SECURITY_EXPORT_ROUTE,
} from "@/lib/security-export-audit";

type AuditRow = {
  action: string;
  actor_id: string;
  route: string;
  target: string | null;
  details: string | null;
  payload: Record<string, unknown>;
};

/** Stub do servidor: aplica IP/user agent como o handler real faz. */
function makeServerLogger(store: AuditRow[], headers: Record<string, string>, userId: string) {
  return vi.fn(async ({ data }: { data: ReturnType<typeof buildSecurityExportAuditEntry> }) => {
    const row: AuditRow = {
      action: data.action,
      actor_id: userId,
      route: data.route,
      target: data.target,
      details: data.details,
      payload: {
        ...data.payload,
        client_ip: headers["x-forwarded-for"]?.split(",")[0]?.trim() ?? null,
        user_agent: headers["user-agent"] ?? null,
        logged_at: new Date().toISOString(),
      },
    };
    store.push(row);
    return row;
  });
}

async function runExportFlow(opts: {
  findings: { internal_id: string }[];
  filter?: string;
  statusFilter?: string;
  store: AuditRow[];
  logger: ReturnType<typeof makeServerLogger>;
}) {
  const correlationId = buildSecurityExportCorrelationId();
  // "download" do XLSX
  const fileName = `security-audit-${correlationId}.xlsx`;
  const entry = buildSecurityExportAuditEntry({
    correlationId,
    internalIds: opts.findings.map((f) => f.internal_id),
    fileName,
    filter: opts.filter,
    statusFilter: opts.statusFilter,
    exportedAt: new Date().toISOString(),
  });
  await opts.logger({ data: entry });
  return { correlationId, fileName };
}

describe("E2E — exportação XLSX de segurança grava auditoria", () => {
  const findings = [
    { internal_id: "pixel_events_realtime_no_select_policy" },
    { internal_id: "referral_invites_no_public_select_gap" },
  ];

  it("registra ação, rota, actor, timestamp, internal_ids e correlation_id", async () => {
    const store: AuditRow[] = [];
    const logger = makeServerLogger(
      store,
      { "x-forwarded-for": "203.0.113.9, 70.41.3.18", "user-agent": "Mozilla/5.0 (E2E)" },
      "11111111-1111-1111-1111-111111111111",
    );

    const before = Date.now();
    const { correlationId, fileName } = await runExportFlow({
      findings,
      filter: "pixel",
      statusFilter: "open",
      store,
      logger,
    });

    expect(logger).toHaveBeenCalledTimes(1);
    expect(store).toHaveLength(1);
    const row = store[0];

    expect(row.action).toBe("export_xlsx");
    expect(row.route).toBe(SECURITY_EXPORT_ROUTE);
    expect(row.actor_id).toBe("11111111-1111-1111-1111-111111111111");
    expect(row.target).toBe(correlationId);

    expect(row.payload.correlation_id).toBe(correlationId);
    expect(row.payload.internal_ids).toEqual(findings.map((f) => f.internal_id));
    expect(row.payload.internal_ids_count).toBe(2);
    expect(row.payload.file_name).toBe(fileName);
    expect(row.payload.filter).toBe("pixel");
    expect(row.payload.status_filter).toBe("open");

    const exportedAt = Date.parse(String(row.payload.exported_at));
    expect(exportedAt).toBeGreaterThanOrEqual(before);
    expect(exportedAt).toBeLessThanOrEqual(Date.now());

    // IP de origem e user agent vêm do servidor.
    expect(row.payload.client_ip).toBe("203.0.113.9");
    expect(row.payload.user_agent).toBe("Mozilla/5.0 (E2E)");
    expect(String(row.details)).toContain("2 finding(s)");
  });

  it("cada exportação usa um correlation_id distinto", async () => {
    const store: AuditRow[] = [];
    const logger = makeServerLogger(store, { "user-agent": "E2E" }, "22222222-2222-2222-2222-222222222222");
    const a = await runExportFlow({ findings, store, logger });
    const b = await runExportFlow({ findings, store, logger });
    expect(a.correlationId).not.toBe(b.correlationId);
    expect(new Set(store.map((r) => r.target)).size).toBe(2);
    expect(store.every((r) => r.payload.client_ip === null)).toBe(true);
  });
});

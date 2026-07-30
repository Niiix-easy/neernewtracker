/**
 * Testes dos módulos independentes de auditoria, ações em lote e paginação
 * do histórico de SLA, além do diagnóstico de conexão Amazon.
 */
import { describe, it, expect } from "vitest";
import {
  auditColumns,
  buildAuditTrace,
  offsetLabel,
  pickClientIp,
  sanitizeTimezone,
  sanitizeTzOffset,
  sanitizeUserAgent,
  shortUserAgent,
  sourceLabel,
} from "@/lib/sla-action-audit";
import {
  BULK_MAX,
  chunkIds,
  planBulkAction,
  selectableIds,
  summarizeBulkResult,
  toggleAllVisible,
  toggleSelection,
  validateBulkNote,
} from "@/lib/sla-bulk-actions";
import {
  clampPage,
  defaultHistoryQuery,
  isoBounds,
  orderColumns,
  pageLabel,
  rangeFor,
  searchPattern,
  totalPages,
} from "@/lib/sla-history-query";
import {
  buildAmazonReport,
  explainAmazonError,
  isAmazonTestOk,
  maskedCredentialHints,
  summarizeAmazonTest,
  type AmazonCheck,
} from "@/lib/amazon-connection-test";
import type { SlaAlertRow } from "@/lib/sla-alerts";

function row(over: Partial<SlaAlertRow> = {}): SlaAlertRow {
  return {
    id: "11111111-1111-1111-1111-111111111111",
    profile_id: "p1",
    profile_name: "Rollup diário",
    rollup_kind: "campaign_metrics",
    trigger: "delay",
    condition: "atraso médio acima de 3h",
    severity: "warning",
    observed_delay_hours: 4,
    observed_failure_rate_pct: 0,
    threshold_delay_hours: 3,
    threshold_failure_rate_pct: 10,
    window_days: 7,
    scope_source: null,
    scope_campaign: null,
    acknowledged: false,
    acknowledged_at: null,
    acknowledged_by: null,
    ack_note: null,
    resolved: false,
    resolved_at: null,
    resolved_by: null,
    resolution_note: null,
    created_at: "2026-07-01T00:00:00.000Z",
    ...over,
  } as SlaAlertRow;
}

describe("sla-action-audit", () => {
  it("prioriza cf-connecting-ip e cai para x-forwarded-for", () => {
    expect(pickClientIp({ "cf-connecting-ip": "203.0.113.7" })).toBe("203.0.113.7");
    expect(pickClientIp({ "x-forwarded-for": "198.51.100.2, 10.0.0.1" })).toBe("198.51.100.2");
    expect(pickClientIp({})).toBeNull();
  });

  it("sanitiza user agent, fuso e offset", () => {
    expect(sanitizeUserAgent("  ")).toBeNull();
    expect(sanitizeUserAgent("x".repeat(600))?.length).toBe(400);
    expect(sanitizeTimezone("America/Sao_Paulo")).toBe("America/Sao_Paulo");
    expect(sanitizeTimezone("")).toBeNull();
    expect(sanitizeTzOffset(180)).toBe(180);
    expect(sanitizeTzOffset(9999)).toBeNull();
    expect(sanitizeTzOffset(undefined)).toBeNull();
  });

  it("monta colunas prefixadas por tipo de ação", () => {
    const trace = buildAuditTrace({
      email: "ops@ner.app",
      ip: "203.0.113.7",
      userAgent: "Mozilla/5.0 Chrome/128",
      timezone: "America/Sao_Paulo",
      tzOffsetMinutes: -180,
      source: "bulk",
    });
    const ack = auditColumns("ack", trace);
    expect(ack.ack_ip).toBe("203.0.113.7");
    expect(ack.ack_source).toBe("bulk");
    const res = auditColumns("resolve", trace);
    expect(res.resolve_timezone).toBe("America/Sao_Paulo");
    expect(res.resolve_tz_offset_minutes).toBe(-180);
  });

  it("formata offset e resume user agent", () => {
    expect(offsetLabel(-180)).toBe("UTC-03:00");
    expect(offsetLabel(330)).toBe("UTC+05:30");
    expect(offsetLabel(null)).toBe("—");
    expect(shortUserAgent("Mozilla/5.0 (Windows NT 10.0) Chrome/128 Safari/537")).toContain("Chrome");
    expect(shortUserAgent(null)).toBe("—");
    expect(sourceLabel("bulk")).toMatch(/lote/i);
  });
});

describe("sla-bulk-actions", () => {
  it("exige observação apenas para resolução", () => {
    expect(validateBulkNote("", "ack")).toBeNull();
    expect(validateBulkNote("", "resolve")).toBeTruthy();
    expect(validateBulkNote("corrigido no rollup", "resolve")).toBeNull();
  });

  it("planeja ignorando alertas já no estado final", () => {
    const rows = [
      row({ id: "a", acknowledged: true }),
      row({ id: "b" }),
      row({ id: "c", resolved: true, acknowledged: true }),
    ];
    const ackPlan = planBulkAction(rows, ["a", "b", "c"], "ack");
    expect(ackPlan.eligible).toEqual(["b"]);
    expect(ackPlan.skipped.length).toBe(2);

    const resolvePlan = planBulkAction(rows, ["a", "b", "c"], "resolve");
    expect(resolvePlan.eligible.sort()).toEqual(["a", "b"]);
    expect(resolvePlan.skipped).toEqual(["c"]);
  });

  it("fatia os ids em blocos e respeita o teto", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `id-${i}`);
    const chunks = chunkIds(ids, 25);
    expect(chunks.length).toBe(3);
    expect(chunks[0].length).toBe(25);
    expect(BULK_MAX).toBeGreaterThanOrEqual(50);
  });

  it("controla seleção da tabela", () => {
    expect(toggleSelection([], "a")).toEqual(["a"]);
    expect(toggleSelection(["a"], "a")).toEqual([]);
    expect(toggleAllVisible(["z"], ["a", "b"], true).sort()).toEqual(["a", "b", "z"]);
    expect(toggleAllVisible(["a", "b", "z"], ["a", "b"], false)).toEqual(["z"]);
    expect(selectableIds([row({ id: "a", resolved: true, acknowledged: true }), row({ id: "b" })], "resolve")).toEqual(["b"]);
  });

  it("resume o resultado em linguagem clara", () => {
    const msg = summarizeBulkResult({
      action: "resolve",
      requested: 3,
      updated: 2,
      skipped: 1,
      failed: 0,
      errors: [],
    });
    expect(msg).toContain("2");
    expect(msg).toMatch(/já estavam/i);
  });
});

describe("sla-history-query", () => {
  it("define query padrão estável", () => {
    const q = defaultHistoryQuery();
    expect(q.page).toBe(1);
    expect(q.sortDir).toBe("desc");
    expect(q).not.toBe(defaultHistoryQuery());
  });

  it("calcula range, páginas e clamp", () => {
    expect(rangeFor(1, 50)).toEqual({ from: 0, to: 49 });
    expect(rangeFor(3, 25)).toEqual({ from: 50, to: 74 });
    expect(totalPages(0, 50)).toBe(1);
    expect(totalPages(101, 50)).toBe(3);
    expect(clampPage(99, 101, 50)).toBe(3);
    expect(clampPage(0, 101, 50)).toBe(1);
  });

  it("gera ordenação estável com desempate por id", () => {
    const cols = orderColumns("handled_at");
    expect(cols[cols.length - 1]).toBe("id");
  });

  it("normaliza busca e limites de datas", () => {
    expect(searchPattern("  ")).toBeNull();
    expect(searchPattern("atraso")).toBe("%atraso%");
    const b = isoBounds("2026-07-01", "2026-07-31");
    expect(b.fromIso).toContain("2026-07-01");
    expect(b.toIso).toContain("2026-07-31");
    expect(isoBounds("", "").fromIso).toBeNull();
    expect(pageLabel(1, 0, 50)).toBe("Nenhum registro");
    expect(pageLabel(2, 120, 50)).toBe("51–100 de 120");
  });
});

describe("amazon-connection-test", () => {
  const checks: AmazonCheck[] = [
    { id: "credentials", label: "Campos", status: "ok", detail: "ok" },
    { id: "lwa", label: "LWA", status: "ok", detail: "ok" },
    { id: "orders_scope", label: "Orders", status: "warn", detail: "sem pedidos recentes" },
  ];

  it("considera aprovado quando não há falhas", () => {
    expect(isAmazonTestOk(checks)).toBe(true);
    // Etapas não críticas (inventário) não reprovam o teste.
    expect(isAmazonTestOk([...checks, { id: "inventory_scope", label: "Inv", status: "fail", detail: "403" }])).toBe(true);
    expect(isAmazonTestOk([{ id: "lwa", label: "LWA", status: "fail", detail: "invalid_grant" }])).toBe(false);
  });

  it("resume e monta relatório completo", () => {
    expect(summarizeAmazonTest(checks)).toMatch(/\d/);
    const report = buildAmazonReport(checks, { account: "Loja BR", startedAt: "2026-07-30T00:00:00.000Z", durationMs: 120 });
    expect(report.ok).toBe(true);
    expect(report.account).toBe("Loja BR");
    expect(report.durationMs).toBe(120);
    expect(report.checks.length).toBe(3);
  });

  it("traduz erros comuns da SP-API", () => {
    expect(explainAmazonError("invalid_grant")).toMatch(/refresh token/i);
    expect(explainAmazonError("403 Forbidden")).toMatch(/permiss/i);
    expect(explainAmazonError(null)).toBeTruthy();
  });

  it("mascara credenciais sensíveis nas dicas", () => {
    const hints = maskedCredentialHints({
      refresh_token: "Atzr|IwEBIsupersecretvalue",
      client_secret: "abcdefghijklmno",
      seller_id: "A1B2C3",
    });
    for (const h of hints) {
      expect(h.hint).not.toContain("supersecretvalue");
      expect(h.hint).not.toContain("abcdefghijklmno");
    }
  });
});

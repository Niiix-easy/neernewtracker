/**
 * Testes dos módulos novos: RBAC do Admin, histórico de correções de SLA,
 * simulador de SLA e adapter Amazon.
 */
import { describe, expect, it } from "vitest";
import {
  adminLevelOf,
  atLeast,
  hasPermission,
  highestRole,
  permissionsFor,
  roleLabel,
} from "@/lib/admin-rbac";
import {
  emptyHistoryFilters,
  filterHistory,
  handleTimeMinutes,
  profileOptions,
  summarizeHistory,
  toHistoryExportRows,
} from "@/lib/sla-history";
import type { SlaAlertRow } from "@/lib/sla-alerts";
import type { SlaProfile } from "@/lib/sla-profiles";
import type { SlaRunLike } from "@/lib/rollup-sla";
import { defaultWindow, scopeRuns, simulateProfiles, simulationToCsv, validateWindow } from "@/lib/sla-simulator";
import { amazonEndpoint, missingAmazonFields, normalizeAmazonOrder, normalizeAmazonProduct } from "@/lib/marketplaces/amazon";
import { getAdapter } from "@/lib/marketplaces";

function alert(over: Partial<SlaAlertRow> = {}): SlaAlertRow {
  return {
    id: crypto.randomUUID(),
    profile_id: "p1",
    profile_name: "Rollup diário",
    rollup_kind: "daily",
    trigger: "delay",
    condition: "Janela de 7 dia(s): atraso médio 5h acima do limite de 2h.",
    severity: "warning",
    observed_delay_hours: 5,
    observed_failure_rate_pct: 0,
    threshold_delay_hours: 2,
    threshold_failure_rate_pct: 20,
    window_days: 7,
    scope_source: null,
    scope_campaign: null,
    acknowledged: true,
    acknowledged_at: "2026-07-10T01:00:00.000Z",
    acknowledged_by: "u1",
    ack_note: "verificando",
    resolved: false,
    resolved_at: null,
    resolved_by: null,
    resolution_note: null,
    created_at: "2026-07-10T00:00:00.000Z",
    ...over,
  };
}

function profile(over: Partial<SlaProfile> = {}): SlaProfile {
  return {
    id: "p1",
    name: "Rollup diário",
    rollup_kind: "daily",
    scope_source: null,
    scope_campaign: null,
    window_days: 7,
    target_hour_utc: 3,
    max_delay_hours: 2,
    max_failure_rate_pct: 20,
    alerts_enabled: true,
    cooldown_minutes: 60,
    active: true,
    version: 1,
    notify_channels: ["internal"],
    notify_email: null,
    notify_slack_webhook: null,
    notify_webhook_url: null,
    created_at: "2026-07-01T00:00:00.000Z",
    updated_at: "2026-07-01T00:00:00.000Z",
    ...over,
  };
}

function run(over: Partial<SlaRunLike> = {}): SlaRunLike {
  return {
    id: crypto.randomUUID(),
    source: "cron",
    status: "success",
    error: null,
    rows_upserted: 10,
    window_days: 7,
    started_at: "2026-07-10T10:00:00.000Z",
    finished_at: "2026-07-10T10:01:00.000Z",
    ...over,
  };
}

describe("RBAC do Admin", () => {
  it("mapeia níveis e permissões por papel", () => {
    expect(adminLevelOf("viewer")).toBe("viewer");
    expect(adminLevelOf("user")).toBeNull();
    expect(hasPermission("viewer", "admin.view")).toBe(true);
    expect(hasPermission("viewer", "sla.ack")).toBe(false);
    expect(hasPermission("operator", "sla.resolve")).toBe(true);
    expect(hasPermission("operator", "sla.profile.rollback")).toBe(false);
    expect(hasPermission("admin", "users.manage")).toBe(true);
    expect(hasPermission("user", "admin.view")).toBe(false);
  });

  it("resolve o maior papel e compara níveis", () => {
    expect(highestRole(["viewer", "admin", "user"])).toBe("admin");
    expect(highestRole(["desconhecido"])).toBe("user");
    expect(atLeast("operator", "viewer")).toBe(true);
    expect(atLeast("viewer", "operator")).toBe(false);
    expect(permissionsFor("viewer")).toEqual(["admin.view"]);
    expect(roleLabel("operator")).toBe("Operador");
  });
});

describe("histórico de correções de SLA", () => {
  it("filtra apenas alertas tratados e calcula o tempo até a correção", () => {
    const rows = [
      alert(),
      alert({ acknowledged: false, acknowledged_at: null, ack_note: null }),
      alert({
        severity: "critical",
        resolved: true,
        resolved_at: "2026-07-10T02:00:00.000Z",
        resolution_note: "reprocessado",
        profile_name: "Exportação",
      }),
    ];
    const filtered = filterHistory(rows, emptyHistoryFilters());
    expect(filtered).toHaveLength(2);
    expect(handleTimeMinutes(rows[0])).toBe(60);
    expect(profileOptions(rows)).toEqual(["Exportação", "Rollup diário"]);

    const onlyResolved = filterHistory(rows, { ...emptyHistoryFilters(), state: "resolved" });
    expect(onlyResolved).toHaveLength(1);

    const bySearch = filterHistory(rows, { ...emptyHistoryFilters(), search: "reprocessado" });
    expect(bySearch).toHaveLength(1);

    const summary = summarizeHistory(filtered);
    expect(summary.total).toBe(2);
    expect(summary.resolved).toBe(1);
    expect(summary.acknowledgedOnly).toBe(1);
    expect(summary.avgHandleMinutes).toBe(90);

    const exported = toHistoryExportRows(filtered);
    expect(exported[0]).toMatchObject({ state: "acknowledged", note: "verificando" });
  });

  it("respeita o filtro de período", () => {
    const rows = [alert({ acknowledged_at: "2026-06-01T00:00:00.000Z" })];
    expect(filterHistory(rows, { ...emptyHistoryFilters(), from: "2026-07-01" })).toHaveLength(0);
    expect(filterHistory(rows, { ...emptyHistoryFilters(), from: "2026-06-01", to: "2026-06-02" })).toHaveLength(1);
  });
});

describe("simulador de SLA", () => {
  it("valida a janela informada", () => {
    expect(validateWindow({ from: "2026-07-01", to: "2026-07-10" })).toBeNull();
    expect(validateWindow({ from: "2026-07-10", to: "2026-07-01" })).toMatch(/anterior/);
    expect(validateWindow({ from: "2020-01-01", to: "2026-07-01" })).toMatch(/180 dias/);
    const w = defaultWindow(new Date("2026-07-15T00:00:00.000Z"), 7);
    expect(w).toEqual({ from: "2026-07-09", to: "2026-07-15" });
  });

  it("aponta o motivo quando não há violação e quando há", () => {
    const w = { from: "2026-07-10", to: "2026-07-10" };
    const ok = simulateProfiles([profile()], [run({ started_at: "2026-07-10T04:00:00.000Z" })], w);
    expect(ok.wouldAlertCount).toBe(0);
    expect(ok.profiles[0].reason).toMatch(/Dentro dos limites/);

    const breach = simulateProfiles([profile()], [run({ started_at: "2026-07-10T12:00:00.000Z" })], w);
    expect(breach.wouldAlertCount).toBe(1);
    expect(breach.profiles[0].draft?.trigger).toBe("delay");
    expect(simulationToCsv(breach)).toContain("would_alert");
  });

  it("respeita o escopo de origem e a ausência de execuções", () => {
    const w = { from: "2026-07-10", to: "2026-07-10" };
    const scoped = scopeRuns([run({ source: "manual" })], { scope_source: "cron" }, w);
    expect(scoped).toHaveLength(0);
    const res = simulateProfiles([profile({ scope_source: "cron" })], [run({ source: "manual" })], w);
    expect(res.profiles[0].reason).toMatch(/Nenhuma execução/);
  });

  it("não gera alerta para perfil inativo ou com alertas desligados", () => {
    const w = { from: "2026-07-10", to: "2026-07-10" };
    const late = [run({ started_at: "2026-07-10T20:00:00.000Z" })];
    expect(simulateProfiles([profile({ active: false })], late, w).wouldAlertCount).toBe(0);
    expect(simulateProfiles([profile({ alerts_enabled: false })], late, w).wouldAlertCount).toBe(0);
  });
});

describe("adapter Amazon (SP-API)", () => {
  it("está registrado no roteador de adapters", () => {
    expect(getAdapter("amazon").platform).toBe("amazon");
  });

  it("valida campos obrigatórios e endpoint por região", () => {
    expect(missingAmazonFields({})).toContain("refresh_token");
    expect(missingAmazonFields({
      seller_id: "A1",
      marketplace_id: "A2Q3Y263D00KWC",
      refresh_token: "r",
      client_id: "c",
      client_secret: "s",
    })).toEqual([]);
    expect(amazonEndpoint("eu")).toMatch(/-eu\./);
    expect(amazonEndpoint(undefined)).toMatch(/-na\./);
  });

  it("normaliza pedidos e anúncios", () => {
    const order = normalizeAmazonOrder({
      AmazonOrderId: "123-456",
      OrderStatus: "Shipped",
      MarketplaceId: "A2Q3Y263D00KWC",
      OrderTotal: { Amount: "199.90", CurrencyCode: "BRL" },
      PurchaseDate: "2026-07-10T00:00:00Z",
    });
    expect(order).toMatchObject({ external_id: "123-456", status: "shipped", gross_amount: 199.9, currency: "BRL" });

    const product = normalizeAmazonProduct({ asin: "B001", sellerSku: "SKU1", productName: "Item", totalQuantity: 5 });
    expect(product).toMatchObject({ external_id: "B001", sku: "SKU1", stock: 5 });
  });
});

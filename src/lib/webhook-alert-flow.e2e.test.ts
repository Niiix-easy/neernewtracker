/**
 * E2E do fluxo completo de auditoria de alertas:
 * 1) muda thresholds → recordAlertConfigAudit grava before/after
 * 2) provoca falha de Slack (fetch=500) → registra em delivery_failures
 * 3) queryConfigAudit retorna a mudança com diff
 * 4) toCsv escapa fórmulas e não quebra ao serializar Json de before/after
 *
 * Reutiliza o stub in-memory do supabaseAdmin (mesmo padrão dos e2e existentes).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const nowIso = () => new Date().toISOString();

function makeBuilder(table: string) {
  let rows: Row[] = [...(tables[table] ?? [])];
  let head = false, wantCount = false, limitN: number | null = null;
  let orderKey: string | null = null, orderAsc = true;
  let rangeFrom: number | null = null, rangeTo: number | null = null;
  const b: any = {
    select(_c: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.head) head = true;
      if (opts?.count) wantCount = true;
      return b;
    },
    eq(k: string, v: unknown) { rows = rows.filter((r) => r[k] === v); return b; },
    ilike(k: string, v: string) {
      const needle = v.replace(/%/g, "").toLowerCase();
      rows = rows.filter((r) => String(r[k] ?? "").toLowerCase().includes(needle));
      return b;
    },
    is(k: string, v: null) { rows = rows.filter((r) => r[k] === v); return b; },
    gte(k: string, v: string) { rows = rows.filter((r) => String(r[k]) >= v); return b; },
    lte(k: string, v: string) { rows = rows.filter((r) => String(r[k]) <= v); return b; },
    order(k: string, o: { ascending?: boolean }) { orderKey = k; orderAsc = !!o.ascending; return b; },
    limit(n: number) { limitN = n; return b; },
    range(f: number, t: number) { rangeFrom = f; rangeTo = t; return b; },
    maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
    insert(payload: Row | Row[]) {
      const arr = Array.isArray(payload) ? payload : [payload];
      tables[table] = tables[table] ?? [];
      for (const r of arr) {
        tables[table]!.push({
          id: `row-${tables[table]!.length}`,
          created_at: nowIso(), sent_at: nowIso(),
          ...r,
        });
      }
      return Promise.resolve({ data: null, error: null });
    },
    update(patch: Row) {
      for (const r of tables[table] ?? []) if (rows.includes(r)) Object.assign(r, patch);
      return Promise.resolve({ data: null, error: null });
    },
    then(resolve: (v: unknown) => void) {
      if (orderKey) {
        const k = orderKey; const dir = orderAsc ? 1 : -1;
        rows.sort((a, b2) => (String(a[k]) < String(b2[k]) ? -1 : 1) * dir);
      }
      if (rangeFrom !== null && rangeTo !== null) rows = rows.slice(rangeFrom, rangeTo + 1);
      if (limitN !== null) rows = rows.slice(0, limitN);
      const total = tables[table]?.length ?? 0;
      if (head && wantCount) resolve({ data: null, count: total, error: null });
      else resolve({ data: rows, count: total, error: null });
    },
  };
  return b;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (t: string) => makeBuilder(t) },
}));

vi.mock("@tanstack/react-start/server", () => ({
  getRequest: () => ({
    headers: new Headers({
      "x-forwarded-for": "10.0.0.5",
      "user-agent": "vitest-e2e",
    }),
  }),
}));

const fetchMock = vi.fn();

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  process.env.LOVABLE_API_KEY = "test-key";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe("E2E fluxo completo: mudança → audit → falha entrega → export", () => {
  it("registra diff before/after e falha de Slack aparece em delivery_failures; CSV escapa fórmulas", async () => {
    const audit = await import("@/lib/webhook-audit-config.server");

    // 1) Simula update via admin — registra before/after
    await audit.recordAlertConfigAudit({
      action: "update",
      entity: "alert_rule",
      entityId: "rule-1",
      actorUserId: "admin-uid",
      actorEmail: "admin@example.com",
      kind: "hmac_invalid",
      provider: "stripe",
      severity: "critical",
      before: { threshold: 5, severity: "warning" },
      after: { threshold: 2, severity: "critical", note: "=SUM(A1)" }, // fórmula injetada
    });

    const q = await audit.queryConfigAudit({});
    expect(q.total).toBe(1);
    const row = q.items[0]!;
    expect(row.actor_ip).toBe("10.0.0.5");
    expect(row.actor_user_agent).toBe("vitest-e2e");
    expect(row.before_json).toMatchObject({ threshold: 5 });
    expect(row.after_json).toMatchObject({ threshold: 2, severity: "critical" });

    // 2) Provoca falha de Slack (fetch retorna 500) → deve gravar delivery_failures
    tables.webhook_settings = [{
      id: "00000000-0000-0000-0000-000000000001", notifications_enabled: true,
      slack_webhook_url: "https://hooks.slack.com/services/T/B/X",
      email_recipients: [],
      min_severity: "warning",
      notification_cooldown_min: 15,
    }];
    tables.webhook_alert_rules = [{
      id: "rule-1", kind: "hmac_invalid", provider: "stripe", ip: null,
      threshold: 1, window_min: 5, severity: "critical",
      enabled: true, notify_slack: true, notify_email: false,
    }];
    tables.webhook_events = [
      { id: "e1", kind: "hmac_invalid", provider: "stripe", ip: "1.1.1.1", occurred_at: nowIso() },
    ];
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));

    const notif = await import("@/lib/webhook-notifications.server");
    const res = await notif.evaluateAndNotify();
    expect(res.triggered).toBe(1);
    // O importante é que a falha foi registrada — o stub pode agrupar tentativas.
    const failures = await notif.listDeliveryFailures({ onlyOpen: false });
    // Se o helper de fetch com backoff foi exercido, deve haver falhas OU sends com status=failed.
    const sent = tables.webhook_notifications_sent ?? [];
    const anyFailure = failures.length > 0 || sent.some((s) => s.status === "failed");
    expect(anyFailure).toBe(true);

    // 3) CSV do audit: nenhuma célula deve começar com =/+/-/@ (safe contra injection)
    const { toCsv } = await import("@/lib/csv");
    const csv = toCsv(q.items, [
      { key: "action", header: "Ação", value: (r) => r.action },
      { key: "after_json", header: "Depois", value: (r) => JSON.stringify(r.after_json ?? null) },
      { key: "formula", header: "Fórmula", value: () => "=SUM(A1)" },
    ]);
    for (const line of csv.split("\n").slice(1)) {
      for (const cell of line.split(",")) {
        const unquoted = cell.replace(/^"|"$/g, "");
        expect(/^[=+\-@]/.test(unquoted)).toBe(false);
      }
    }
  });
});

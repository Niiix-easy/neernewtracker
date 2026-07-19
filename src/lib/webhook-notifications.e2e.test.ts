/**
 * E2E de notificações: garante que HMAC inválido e rate-limit disparam
 * Slack/email com respeito ao cooldown configurado. Usa stub in-memory
 * do supabaseAdmin para simular o Cloud sem depender de rede.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const nowIso = () => new Date().toISOString();

// Query builder mínimo que cobre as chamadas em webhook-notifications.server.ts
function makeBuilder(table: string) {
  let rows: Row[] = [...(tables[table] ?? [])];
  let head = false;
  let wantCount = false;
  let limitN: number | null = null;
  let orderKey: string | null = null;
  let orderAsc = true;

  const applyFilter = (k: string, v: unknown) => { rows = rows.filter((r) => r[k] === v); };
  const b: any = {
    select(_cols: string, opts?: { count?: string; head?: boolean }) {
      if (opts?.head) head = true;
      if (opts?.count) wantCount = true;
      return b;
    },
    eq(k: string, v: unknown) { applyFilter(k, v); return b; },
    gte(k: string, v: string) { rows = rows.filter((r) => String(r[k]) >= v); return b; },
    order(k: string, o: { ascending?: boolean }) { orderKey = k; orderAsc = !!o.ascending; return b; },
    limit(n: number) { limitN = n; return b; },
    maybeSingle() {
      return Promise.resolve({ data: rows[0] ?? null, error: null });
    },
    insert(payload: Row | Row[]) {
      const arr = Array.isArray(payload) ? payload : [payload];
      tables[table] = tables[table] ?? [];
      for (const r of arr) tables[table]!.push({ sent_at: nowIso(), created_at: nowIso(), ...r });
      return Promise.resolve({ data: null, error: null });
    },
    then(resolve: (v: unknown) => void) {
      if (orderKey) {
        const k = orderKey; const dir = orderAsc ? 1 : -1;
        rows.sort((a, b2) => (String(a[k]) < String(b2[k]) ? -1 : 1) * dir);
      }
      if (limitN !== null) rows = rows.slice(0, limitN);
      if (head && wantCount) resolve({ data: null, count: rows.length, error: null });
      else resolve({ data: rows, error: null });
    },
  };
  return b;
}

vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: { from: (t: string) => makeBuilder(t) },
}));

const fetchMock = vi.fn(async () => new Response("ok", { status: 200 }));

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  process.env.LOVABLE_API_KEY = "test-key";
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

async function loadNotify() {
  return await import("@/lib/webhook-notifications.server");
}

function seedConfig(overrides: Partial<Record<string, unknown>> = {}) {
  tables.webhook_settings = [{
    id: "00000000-0000-0000-0000-000000000001",
    notifications_enabled: true,
    slack_webhook_url: "https://hooks.slack.com/services/T/B/X",
    email_recipients: ["ops@example.com"],
    min_severity: "warning",
    notification_cooldown_min: 10,
    ...overrides,
  }];
}

function seedRule(kind: string, threshold = 1, overrides: Partial<Row> = {}) {
  tables.webhook_alert_rules = tables.webhook_alert_rules ?? [];
  tables.webhook_alert_rules.push({
    id: `rule-${kind}-${tables.webhook_alert_rules.length}`,
    kind, provider: null, ip: null,
    threshold, window_min: 5, severity: "warning",
    enabled: true, notify_slack: true, notify_email: true,
    ...overrides,
  });
}

function seedEvent(kind: string, minutesAgo = 0) {
  tables.webhook_events = tables.webhook_events ?? [];
  const ts = new Date(Date.now() - minutesAgo * 60_000).toISOString();
  tables.webhook_events.push({ id: `e${tables.webhook_events.length}`, kind, provider: "stripe", ip: "1.1.1.1", occurred_at: ts });
}

describe("E2E notificações: HMAC inválido e rate-limit disparam alertas", () => {
  it("HMAC inválido acima do limiar → Slack + Email enviados", async () => {
    seedConfig();
    seedRule("hmac_invalid", 2);
    seedEvent("hmac_invalid"); seedEvent("hmac_invalid"); seedEvent("hmac_invalid");

    const { evaluateAndNotify } = await loadNotify();
    const res = await evaluateAndNotify();

    expect(res.triggered).toBe(1);
    expect(res.sent).toBe(2); // slack + email
    expect(res.failed).toBe(0);
    const urls = fetchMock.mock.calls.map((c: unknown[]) => String(c[0]));
    expect(urls.some((u) => u.includes("hooks.slack.com"))).toBe(true);
    expect(urls.some((u) => u.includes("email.lovable.app"))).toBe(true);
  });

  it("rate-limit acima do limiar → notifica", async () => {
    seedConfig();
    seedRule("rate_limited", 3);
    for (let i = 0; i < 4; i++) seedEvent("rate_limited");

    const { evaluateAndNotify } = await loadNotify();
    const res = await evaluateAndNotify();
    expect(res.triggered).toBe(1);
    expect(res.sent).toBeGreaterThanOrEqual(1);
  });

  it("cooldown respeitado: segunda avaliação em janela → skipped_cooldown", async () => {
    seedConfig({ notification_cooldown_min: 60 });
    seedRule("hmac_invalid", 1);
    seedEvent("hmac_invalid");

    const { evaluateAndNotify } = await loadNotify();
    const first = await evaluateAndNotify();
    expect(first.sent).toBe(2);

    fetchMock.mockClear();
    // Nova avaliação imediata — cooldown ativo
    const second = await evaluateAndNotify();
    expect(second.triggered).toBe(1);
    expect(second.sent).toBe(0);
    expect(second.skipped).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();

    // Auditoria registrou skipped_cooldown para ambos canais
    const audit = tables.webhook_notifications_sent ?? [];
    const skipped = audit.filter((r) => r.status === "skipped_cooldown");
    expect(skipped.length).toBe(2);
  });

  it("severidade abaixo do mínimo → não notifica", async () => {
    seedConfig({ min_severity: "critical" });
    seedRule("hmac_invalid", 1, { severity: "warning" });
    seedEvent("hmac_invalid");

    const { evaluateAndNotify } = await loadNotify();
    const res = await evaluateAndNotify();
    expect(res.triggered).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("notificações desabilitadas → registra skipped_disabled sem enviar", async () => {
    seedConfig({ notifications_enabled: false });
    seedRule("hmac_invalid", 1);
    seedEvent("hmac_invalid");

    const { evaluateAndNotify } = await loadNotify();
    const res = await evaluateAndNotify();
    expect(res.triggered).toBe(1);
    expect(res.sent).toBe(0);
    expect(res.skipped).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
    const audit = tables.webhook_notifications_sent ?? [];
    expect(audit.every((r) => r.status === "skipped_disabled")).toBe(true);
  });
});

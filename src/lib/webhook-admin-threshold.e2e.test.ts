/**
 * E2E do fluxo admin: ajusta thresholds/severidades via upsert de regras,
 * provoca falhas de HMAC/rate-limit registrando eventos, executa a
 * avaliação e verifica que Slack/Email são notificados respeitando o
 * cooldown configurado no admin.
 *
 * Usa o mesmo stub in-memory de supabaseAdmin do e2e de notificações.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const nowIso = () => new Date().toISOString();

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
    maybeSingle() { return Promise.resolve({ data: rows[0] ?? null, error: null }); },
    insert(payload: Row | Row[]) {
      const arr = Array.isArray(payload) ? payload : [payload];
      tables[table] = tables[table] ?? [];
      for (const r of arr) tables[table]!.push({ sent_at: nowIso(), created_at: nowIso(), ...r });
      return Promise.resolve({ data: null, error: null });
    },
    update(patch: Row) {
      for (const r of tables[table] ?? []) {
        if (rows.includes(r)) Object.assign(r, patch);
      }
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

/**
 * Simula o efeito do formulário admin: grava config e regras direto
 * nas tabelas (o UI chama upsertAlertRule/updateNotificationConfig
 * que fazem exatamente estas escritas).
 */
function adminSaveConfig(cfg: Partial<Row>) {
  tables.webhook_settings = [{
    id: "00000000-0000-0000-0000-000000000001",
    notifications_enabled: true,
    slack_webhook_url: "https://hooks.slack.com/services/T/B/X",
    email_recipients: ["ops@example.com"],
    min_severity: "warning",
    notification_cooldown_min: 30,
    ...cfg,
  }];
}

function adminUpsertRule(rule: Partial<Row>) {
  tables.webhook_alert_rules = tables.webhook_alert_rules ?? [];
  tables.webhook_alert_rules.push({
    id: `rule-${tables.webhook_alert_rules.length}`,
    kind: "hmac_invalid", provider: null, ip: null,
    threshold: 3, window_min: 5, severity: "warning",
    enabled: true, notify_slack: true, notify_email: true,
    ...rule,
  });
}

function provokeEvent(kind: string, provider = "stripe") {
  tables.webhook_events = tables.webhook_events ?? [];
  tables.webhook_events.push({
    id: `e${tables.webhook_events.length}`,
    kind, provider, ip: "1.1.1.1", occurred_at: nowIso(),
  });
}

describe("E2E admin: ajusta thresholds → provoca falha → cooldown respeitado", () => {
  it("threshold baixo definido no admin dispara alerta; segunda avaliação respeita cooldown", async () => {
    // Admin salva config com cooldown 30min
    adminSaveConfig({ notification_cooldown_min: 30 });
    // Admin cria regra HMAC threshold=2 para provider stripe
    adminUpsertRule({ kind: "hmac_invalid", provider: "stripe", threshold: 2, severity: "critical" });

    // Provoca 2 falhas HMAC
    provokeEvent("hmac_invalid", "stripe");
    provokeEvent("hmac_invalid", "stripe");

    const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
    const first = await evaluateAndNotify();
    expect(first.triggered).toBe(1);
    expect(first.sent).toBe(2); // slack + email

    // Segunda avaliação imediata: cooldown ativo
    fetchMock.mockClear();
    const second = await evaluateAndNotify();
    expect(second.triggered).toBe(1);
    expect(second.sent).toBe(0);
    expect(second.skipped).toBe(2);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("regra rate_limited por provider dispara e respeita cooldown do admin", async () => {
    adminSaveConfig({ notification_cooldown_min: 15 });
    adminUpsertRule({ kind: "rate_limited", provider: "hotmart", threshold: 3, severity: "warning" });

    for (let i = 0; i < 4; i++) provokeEvent("rate_limited", "hotmart");

    const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
    const r1 = await evaluateAndNotify();
    expect(r1.triggered).toBe(1);
    expect(r1.sent).toBeGreaterThanOrEqual(1);

    fetchMock.mockClear();
    const r2 = await evaluateAndNotify();
    expect(r2.sent).toBe(0);
    expect(r2.skipped).toBeGreaterThan(0);
  });

  it("ajuste de severidade mínima no admin filtra regras abaixo do nível", async () => {
    adminSaveConfig({ min_severity: "critical" });
    adminUpsertRule({ kind: "hmac_invalid", threshold: 1, severity: "warning" });
    provokeEvent("hmac_invalid");

    const { evaluateAndNotify } = await import("@/lib/webhook-notifications.server");
    const r = await evaluateAndNotify();
    expect(r.triggered).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

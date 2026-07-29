/**
 * Suíte E2E da trilha de notificações:
 *
 * 1. Rota protegida de exportação JSON (auth, papel, rate limit, tetos de
 *    tamanho e auditoria de download).
 * 2. Filtros avançados aplicados sobre dados de teste.
 * 3. Indicadores de conexão do realtime e fallback para polling.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  TRAIL_EXPORT_LIMITS,
  capRows,
  decideTrailExportRate,
  enforceByteLimit,
} from "@/lib/trail-export-limits";
import {
  classifyErrorType,
  countByErrorType,
  filterAttempts,
} from "@/lib/notification-trail-filters";
import {
  POLLING_INTERVAL_MS,
  describeRealtimeStatus,
  mapRealtimeStatus,
  shouldPoll,
} from "@/lib/realtime-status";
import {
  buildErrorTypeAlertMessage,
  evaluateErrorTypeBreaches,
  type AttemptEntry,
} from "@/lib/notification-thresholds";
import { attemptsToCsv, parseExportRange } from "@/lib/trail-export-csv";

/* ------------------------- dados de teste ------------------------- */

type Row = Record<string, unknown>;
const tables: Record<string, Row[]> = {};
const inserted: Row[] = [];

let currentUser: { id: string; email: string } | null = { id: "admin-1", email: "a@b.c" };
let isAdmin = true;

function makeBuilder(table: string) {
  let rows = [...(tables[table] ?? [])];
  let head = false;
  const builder: Record<string, unknown> = {
    select: (_cols?: string, opts?: { count?: string; head?: boolean }) => {
      head = Boolean(opts?.head);
      return builder;
    },
    eq: (col: string, val: unknown) => {
      rows = rows.filter((r) => r[col] === val);
      return builder;
    },
    in: (col: string, vals: unknown[]) => {
      rows = rows.filter((r) => vals.includes(r[col]));
      return builder;
    },
    gte: (col: string, val: string) => {
      rows = rows.filter((r) => String(r[col]) >= val);
      return builder;
    },
    lte: (col: string, val: string) => {
      rows = rows.filter((r) => String(r[col]) <= val);
      return builder;
    },
    order: () => builder,
    range: (from: number, to: number) =>
      Promise.resolve({ data: rows.slice(from, to + 1), error: null, count: rows.length }),
    limit: () => Promise.resolve({ data: rows, error: null }),
    maybeSingle: () => Promise.resolve({ data: rows[0] ?? null, error: null }),
    insert: (row: Row) => {
      inserted.push({ __table: table, ...row });
      tables[table] = [...(tables[table] ?? []), { created_at: new Date().toISOString(), ...row }];
      return Promise.resolve({ data: null, error: null });
    },
    then: (res: (v: { data: Row[] | null; error: null; count: number }) => unknown) =>
      Promise.resolve({ data: head ? null : rows, error: null, count: rows.length }).then(res),
  };
  return builder;
}


vi.mock("@/integrations/supabase/client.server", () => ({
  supabaseAdmin: {
    from: (t: string) => makeBuilder(t),
    auth: { getUser: async () => ({ data: { user: currentUser }, error: currentUser ? null : new Error("no") }) },
    rpc: async () => ({ data: isAdmin, error: null }),
  },
}));

const { Route } = await import("@/routes/api/admin/notification-trail.$correlationId");
const GET = (Route as never as { options: { server: { handlers: { GET: unknown } } } }).options
  .server.handlers.GET as (c: {
  request: Request;
  params: Record<string, string>;
}) => Promise<Response>;

function req(token: string | null, qs = "") {
  return new Request(`http://localhost/api/admin/notification-trail/corr-1${qs}`, {
    headers: token
      ? { authorization: `Bearer ${token}`, "user-agent": "vitest", "x-forwarded-for": "10.0.0.9" }
      : {},
  });
}

function attempt(i: number, over: Partial<Row> = {}): Row {
  return {
    id: `a${i}`,
    correlation_id: "corr-1",
    kind: "export_ready",
    attempt_no: i,
    outcome: "failed",
    status_after: "pending",
    backoff_ms: 1000 * i,
    next_attempt_at: null,
    error: "Request timed out",
    source: "cron",
    created_at: new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString(),
    ...over,
  };
}

beforeEach(() => {
  for (const k of Object.keys(tables)) delete tables[k];
  inserted.length = 0;
  currentUser = { id: "admin-1", email: "a@b.c" };
  isAdmin = true;
  tables.notification_attempt_log = [attempt(1), attempt(2, { error: "429 too many requests" })];
  tables.app_notification_queue = [
    { id: "q1", correlation_id: "corr-1", status: "failed", created_at: "2026-01-01T00:00:00Z" },
  ];
});

/* ------------------------- 1. rota JSON ------------------------- */

describe("E2E — exportação JSON da trilha", () => {
  it("401 sem bearer", async () => {
    expect((await GET({ request: req(null), params: { correlationId: "corr-1" } })).status).toBe(401);
  });

  it("401 com token inválido", async () => {
    currentUser = null;
    expect((await GET({ request: req("bad"), params: { correlationId: "corr-1" } })).status).toBe(401);
  });

  it("403 para usuário sem papel admin", async () => {
    isAdmin = false;
    expect((await GET({ request: req("t"), params: { correlationId: "corr-1" } })).status).toBe(403);
  });

  it("400 para correlation id ausente", async () => {
    expect((await GET({ request: req("t"), params: { correlationId: "  " } })).status).toBe(400);
  });

  it("200 retorna trilha, actor e audita o download", async () => {
    const res = await GET({ request: req("t"), params: { correlationId: "corr-1" } });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.correlationId).toBe("corr-1");
    expect(body.attempts).toHaveLength(2);
    expect(body.actor).toMatchObject({ userId: "admin-1", email: "a@b.c", ip: "10.0.0.9" });

    const audit = inserted.filter((r) => r.__table === "trail_export_downloads");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actor_user_id: "admin-1", status: "allowed", correlation_id: "corr-1" });
    expect(Number(audit[0].bytes)).toBeGreaterThan(0);
  });

  it("429 quando o limite da janela é atingido e registra o bloqueio", async () => {
    const now = Date.now();
    tables.trail_export_downloads = Array.from({ length: TRAIL_EXPORT_LIMITS.maxDownloads }, (_, i) => ({
      actor_user_id: "admin-1",
      status: "allowed",
      created_at: new Date(now - i * 1000).toISOString(),
    }));

    const res = await GET({ request: req("t"), params: { correlationId: "corr-1" } });
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBeTruthy();
    const blocked = inserted.filter((r) => r.status === "rate_limited");
    expect(blocked).toHaveLength(1);
    expect(blocked[0].actor_user_id).toBe("admin-1");
  });
});

/* ------------------------- limites ------------------------- */

describe("limites de rate e tamanho", () => {
  const now = new Date("2026-01-01T00:10:00.000Z");

  it("permite abaixo do limite", () => {
    const d = decideTrailExportRate(["2026-01-01T00:09:00.000Z"], now);
    expect(d.allowed).toBe(true);
  });

  it("bloqueia no limite e calcula retry", () => {
    const ts = Array.from({ length: TRAIL_EXPORT_LIMITS.maxDownloads }, (_, i) =>
      new Date(now.getTime() - (i + 1) * 1000).toISOString(),
    );
    const d = decideTrailExportRate(ts, now);
    expect(d.allowed).toBe(false);
    if (!d.allowed) expect(d.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("ignora downloads fora da janela", () => {
    const old = Array.from({ length: 50 }, () => "2020-01-01T00:00:00.000Z");
    expect(decideTrailExportRate(old, now).allowed).toBe(true);
  });

  it("corta linhas acima do teto", () => {
    const r = capRows([1, 2, 3, 4], 2);
    expect(r.rows).toEqual([1, 2]);
    expect(r.truncated).toBe(true);
    expect(r.dropped).toBe(2);
  });

  it("respeita o teto de bytes truncando tentativas", () => {
    const big = Array.from({ length: 400 }, (_, i) => ({ i, error: "x".repeat(200) }));
    const out = enforceByteLimit({ attempts: big, archivedAttempts: [], truncated: false }, 5000);
    expect(out.truncated).toBe(true);
    expect(out.bytes).toBeLessThanOrEqual(5000);
  });
});

/* ------------------------- 2. filtros ------------------------- */

describe("E2E — filtros avançados com dados de teste", () => {
  const base = {
    queueItemId: "q1",
    correlationId: "corr-1",
    kind: "export_ready",
    attemptNo: 1,
    outcome: "failed",
    statusAfter: "pending",
    backoffMs: 1000,
    nextAttemptAt: null,
  };
  const rows = [
    { ...base, id: "1", error: "Request timed out", source: "cron", createdAt: "2026-01-01T00:01:00Z" },
    { ...base, id: "2", error: "429 too many requests", source: "manual", createdAt: "2026-01-01T00:02:00Z" },
    { ...base, id: "3", error: null, source: "process", createdAt: "2026-01-01T00:03:00Z" },
  ] as unknown as AttemptEntry[];

  it("filtra por tipo de erro derivado", () => {
    expect(filterAttempts(rows, { errorTypes: ["rate_limit"] }).map((r) => r.id)).toEqual(["2"]);
    expect(filterAttempts(rows, { errorTypes: ["none"] }).map((r) => r.id)).toEqual(["3"]);
  });

  it("combina busca livre e tipo", () => {
    expect(filterAttempts(rows, { errorTypes: ["timeout"], search: "timed" }).map((r) => r.id)).toEqual(["1"]);
    expect(filterAttempts(rows, { errorTypes: ["timeout"], search: "inexistente" })).toHaveLength(0);
  });

  it("resume as categorias exibidas nos chips", () => {
    const counts = countByErrorType(rows);
    expect(counts).toMatchObject({ timeout: 1, rate_limit: 1, none: 1 });
    expect(classifyErrorType("deadlock detected")).toBe("database");
  });
});

/* ------------------------- 3. realtime ------------------------- */

describe("E2E — indicadores de conexão do realtime", () => {
  it("mapeia status do canal", () => {
    expect(mapRealtimeStatus("SUBSCRIBED")).toBe("connected");
    expect(mapRealtimeStatus("CHANNEL_ERROR")).toBe("error");
    expect(mapRealtimeStatus("TIMED_OUT")).toBe("error");
    expect(mapRealtimeStatus("CLOSED")).toBe("polling");
    expect(mapRealtimeStatus("JOINING")).toBe("connecting");
  });

  it("ativa polling apenas quando o tempo real não entrega eventos", () => {
    expect(shouldPoll("connected")).toBe(false);
    expect(shouldPoll("paused")).toBe(false);
    expect(shouldPoll("error")).toBe(true);
    expect(shouldPoll("polling")).toBe(true);
    expect(shouldPoll("connecting")).toBe(true);
    expect(POLLING_INTERVAL_MS).toBe(15_000);
  });

  it("descreve cada estado para o usuário", () => {
    expect(describeRealtimeStatus("connected")).toMatch(/conectado/i);
    expect(describeRealtimeStatus("error")).toMatch(/polling/i);
    expect(describeRealtimeStatus("paused")).toMatch(/pausada/i);
  });
});

/* ------------------------- 4. CSV + paginação + auditoria de filtros ---- */

describe("E2E — export CSV e paginação server-side", () => {
  it("gera CSV com cabeçalho e separador do Excel", async () => {
    const res = await GET({
      request: req("t", "?format=csv&limit=1&offset=0&errorTypes=rate_limit&search=429&from=2026-01-01T00:00:00.000Z"),
      params: { correlationId: "corr-1" },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    // Response.text() remove o BOM na decodificação; validamos nos bytes crus.
    const raw = new Uint8Array(await res.arrayBuffer());
    expect([raw[0], raw[1], raw[2]]).toEqual([0xef, 0xbb, 0xbf]);
    const text = new TextDecoder().decode(raw);
    expect(text.split("\r\n")[0]).toContain('"correlation_id";"created_at"');
  });

  it("expõe o intervalo baixado e o próximo offset", async () => {
    const res = await GET({ request: req("t", "?limit=1&offset=0"), params: { correlationId: "corr-1" } });
    const body = await res.json();
    expect(body.pagination).toMatchObject({ offset: 0, limit: 1, total: 2, nextOffset: 1, hasMore: true });
    expect(res.headers.get("x-export-total")).toBe("2");
    expect(res.headers.get("x-export-next-offset")).toBe("1");
  });

  it("audita formato, intervalo e filtros avançados usados", async () => {
    await GET({
      request: req("t", "?format=csv&offset=5&limit=50&sources=cron&errorTypes=timeout&search=timed"),
      params: { correlationId: "corr-1" },
    });
    const audit = inserted.filter((r) => r.__table === "trail_export_downloads");
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ format: "csv", offset_rows: 5, limit_rows: 50 });
    expect(audit[0].filters).toMatchObject({
      sources: ["cron"],
      errorTypes: ["timeout"],
      search: "timed",
      format: "csv",
    });
  });

  it("bloqueia quando o mesmo correlation_id excede o limite da janela", async () => {
    const now = Date.now();
    tables.trail_export_downloads = Array.from({ length: TRAIL_EXPORT_LIMITS.maxDownloads }, (_, i) => ({
      actor_user_id: "admin-1",
      correlation_id: "corr-1",
      status: "allowed",
      created_at: new Date(now - i * 1000).toISOString(),
    }));
    const res = await GET({ request: req("t"), params: { correlationId: "corr-1" } });
    expect(res.status).toBe(429);
    expect(res.headers.get("x-export-rate-scope")).toBeTruthy();
  });
});

describe("E2E — CSV puro e paginação", () => {
  it("escapa aspas e neutraliza fórmulas", () => {
    const csv = attemptsToCsv([{ a: '=cmd|"x"', b: null }], ["a", "b"]);
    expect(csv).toContain(`"'=cmd|""x"""`);
    expect(csv).toContain('"a";"b"');
  });

  it("normaliza offset/limit inválidos e respeita o teto", () => {
    expect(parseExportRange(new URLSearchParams("offset=-3&limit=99999"), 5000, 1000)).toEqual({
      offset: 0,
      limit: 5000,
    });
    expect(parseExportRange(new URLSearchParams(""), 5000, 1000)).toEqual({ offset: 0, limit: 1000 });
  });
});

/* ------------------------- 5. alertas por tipo de erro ------------------ */

describe("E2E — alertas de falhas persistentes por tipo de erro", () => {
  const failures = [
    ...Array.from({ length: 5 }, (_, i) => ({
      correlationId: "corr-1",
      errorType: "timeout",
      error: "Request timed out",
      createdAt: `2026-01-01T00:0${i}:00Z`,
    })),
    { correlationId: "corr-2", errorType: "timeout", error: "t", createdAt: "2026-01-01T00:01:00Z" },
    { correlationId: "corr-1", errorType: "none", error: null, createdAt: "2026-01-01T00:02:00Z" },
  ];

  it("agrupa por correlação + tipo e aplica o limite", () => {
    const breaches = evaluateErrorTypeBreaches(failures, { enabled: true, errorTypeThreshold: 5 });
    expect(breaches).toHaveLength(1);
    expect(breaches[0]).toMatchObject({ correlationId: "corr-1", errorType: "timeout", count: 5 });
  });

  it("respeita o desligamento dos alertas", () => {
    expect(evaluateErrorTypeBreaches(failures, { enabled: false, errorTypeThreshold: 1 })).toHaveLength(0);
  });

  it("inclui correlação e contagem na mensagem interna", () => {
    const [breach] = evaluateErrorTypeBreaches(failures, { enabled: true, errorTypeThreshold: 5 });
    const msg = buildErrorTypeAlertMessage({
      breach,
      detectedAt: "2026-01-01T01:00:00Z",
      cooldownMinutes: 60,
      windowMinutes: 60,
    });
    expect(msg.subject).toContain("corr-1");
    expect(msg.subject).toContain("5");
    expect(msg.body).toContain("timeout");
    expect(msg.deepLink).toContain("correlationId=corr-1");
    expect(msg.payload).toMatchObject({ observed: 5, error_type: "timeout" });
  });
});

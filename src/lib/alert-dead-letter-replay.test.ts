import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  replayDeadLetter,
  replayPendingDeadLetters,
  type DeadLetterRow,
} from "@/lib/alert-dead-letter-replay.server";

/**
 * Fake do client admin: guarda dead-letters em memória, registra tentativas
 * e permite simular respostas do destino (Slack/webhook).
 */
function makeDb(rows: Array<Record<string, any>>) {
  const state = {
    deadLetters: rows.map((r) => ({ ...r })),
    attempts: [] as Array<Record<string, any>>,
    emails: [] as Array<Record<string, any>>,
    destination: { slack_webhook_url: "https://hooks.example/x" } as Record<string, any> | null,
  };

  const dlQuery = () => {
    const filters: Array<(r: any) => boolean> = [];
    const api: any = {
      select: () => api,
      eq: (col: string, val: unknown) => {
        filters.push((r) => r[col] === val);
        return api;
      },
      ilike: (col: string, pattern: string) => {
        const term = pattern.replace(/%/g, "").toLowerCase();
        filters.push((r) => String(r[col] ?? "").toLowerCase().includes(term));
        return api;
      },
      in: (col: string, vals: unknown[]) => {
        filters.push((r) => vals.includes(r[col]));
        return api;
      },
      order: () => api,
      limit: (n: number) => {
        api._limit = n;
        return api;
      },
      maybeSingle: async () => ({ data: state.destination, error: null }),
      update: (patch: Record<string, unknown>) => ({
        eq: async (col: string, val: unknown) => {
          for (const r of state.deadLetters) if (r[col] === val) Object.assign(r, patch);
          return { error: null };
        },
      }),
      then: undefined,
    };
    // torna o builder "thenable" para `await q`
    api.then = (resolve: (v: any) => void) => {
      const data = state.deadLetters
        .filter((r) => filters.every((f) => f(r)))
        .slice(0, api._limit ?? 100);
      resolve({ data, error: null });
    };
    return api;
  };

  const supabaseAdmin = {
    from(table: string) {
      if (table === "alert_dead_letters") return dlQuery();
      if (table === "alert_delivery_attempts") {
        return {
          insert: async (row: any) => {
            state.attempts.push(row);
            return { error: null };
          },
        };
      }
      if (table === "webhook_notifications_sent") {
        return {
          insert: async (row: any) => {
            state.emails.push(row);
            return { error: null };
          },
        };
      }
      if (table === "alert_destinations") {
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: state.destination, error: null }) }),
          }),
        };
      }
      throw new Error(`tabela inesperada: ${table}`);
    },
  };

  return { state, supabaseAdmin: supabaseAdmin as never };
}

const pending = (over: Partial<DeadLetterRow> & Record<string, any> = {}) => ({
  id: over.id ?? "11111111-1111-1111-1111-111111111111",
  channel: "webhook",
  metric: "queue_backlog",
  correlation_id: "corr-1",
  payload: { text: "fila com backlog" },
  status: "pending",
  attempts: 3,
  last_error: "timeout: ETIMEDOUT",
  created_at: new Date().toISOString(),
  ...over,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("fetch", vi.fn(async () => new Response("ok", { status: 200 })));
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Executa a promise deixando os `setTimeout` do backoff correrem. */
async function run<T>(p: Promise<T>): Promise<T> {
  const done = p.then((v) => v);
  await vi.runAllTimersAsync();
  return done;
}

describe("replay manual de alert_dead_letters", () => {
  it("reenvia, marca como resolvido e registra a tentativa como manual", async () => {
    const { state, supabaseAdmin } = makeDb([pending()]);
    const res = await run(
      replayDeadLetter(supabaseAdmin, state.deadLetters[0] as never, {
        mode: "manual_replay",
        actorUserId: "admin-1",
      }),
    );

    expect(res).toMatchObject({ delivered: true, error: null });
    expect(state.deadLetters[0].status).toBe("resolved");
    expect(state.deadLetters[0].resolved_at).toBeTruthy();
    expect(state.attempts.at(-1)).toMatchObject({
      mode: "manual_replay",
      actor_user_id: "admin-1",
      replay_of: state.deadLetters[0].id,
      status: "delivered",
    });
  });

  it("é idempotente: item já resolvido não é reenviado", async () => {
    const { state, supabaseAdmin } = makeDb([pending({ status: "resolved" })]);
    const res = await run(replayDeadLetter(supabaseAdmin, state.deadLetters[0] as never));
    expect(res).toMatchObject({ delivered: true, skipped: true });
    expect(state.attempts).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("falha permanente mantém pendente e não marca resolvido", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 403 })));
    const { state, supabaseAdmin } = makeDb([pending()]);
    const res = await run(replayDeadLetter(supabaseAdmin, state.deadLetters[0] as never));
    expect(res.delivered).toBe(false);
    expect(state.deadLetters[0].status).toBe("pending");
    expect(state.attempts.at(-1)?.status).toBe("dead_letter");
  });

  it("429 é retentado com backoff antes de entregar", async () => {
    let calls = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        calls += 1;
        return new Response("", { status: calls === 1 ? 429 : 200 });
      }),
    );
    const { state, supabaseAdmin } = makeDb([pending()]);
    const res = await run(replayDeadLetter(supabaseAdmin, state.deadLetters[0] as never));
    expect(res.delivered).toBe(true);
    expect(res.attempts).toBeGreaterThan(1);
    expect(state.attempts.some((a) => a.http_status === 429 && a.status === "retrying")).toBe(true);
    expect(state.deadLetters[0].status).toBe("resolved");
  });

  it("canal e-mail grava a notificação interna em vez de chamar webhook", async () => {
    const { state, supabaseAdmin } = makeDb([
      pending({ channel: "email", payload: { to: "admin@app.com", subject: "S", text: "T" } }),
    ]);
    const res = await run(replayDeadLetter(supabaseAdmin, state.deadLetters[0] as never));
    expect(res.delivered).toBe(true);
    expect(state.emails).toHaveLength(1);
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("replay automático em lote", () => {
  it("processa só os pendentes e resolve todos que entregam", async () => {
    const { state, supabaseAdmin } = makeDb([
      pending({ id: "11111111-1111-1111-1111-111111111111" }),
      pending({ id: "22222222-2222-2222-2222-222222222222" }),
      pending({ id: "33333333-3333-3333-3333-333333333333", status: "resolved" }),
    ]);
    const res = await run(replayPendingDeadLetters(supabaseAdmin, { max: 10 }));
    expect(res).toMatchObject({ processed: 2, delivered: 2, failed: 0, skipped: 0 });
    expect(state.deadLetters.every((r) => r.status === "resolved")).toBe(true);
    expect(state.attempts.every((a) => a.mode === "auto_replay")).toBe(true);
  });

  it("filtra por canal", async () => {
    const { supabaseAdmin } = makeDb([
      pending({ id: "11111111-1111-1111-1111-111111111111", channel: "webhook" }),
      pending({
        id: "22222222-2222-2222-2222-222222222222",
        channel: "email",
        payload: { to: "a@b.c" },
      }),
    ]);
    const res = await run(replayPendingDeadLetters(supabaseAdmin, { channel: "email" }));
    expect(res.processed).toBe(1);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("filtra por motivo da falha (last_error)", async () => {
    const { supabaseAdmin } = makeDb([
      pending({ id: "11111111-1111-1111-1111-111111111111", last_error: "timeout: ETIMEDOUT" }),
      pending({ id: "22222222-2222-2222-2222-222222222222", last_error: "rate_limited: 429" }),
    ]);
    const res = await run(replayPendingDeadLetters(supabaseAdmin, { reason: "429" }));
    expect(res.processed).toBe(1);
  });

  it("rodar duas vezes seguidas não reprocessa o que já resolveu", async () => {
    const { supabaseAdmin } = makeDb([pending()]);
    const first = await run(replayPendingDeadLetters(supabaseAdmin, {}));
    const second = await run(replayPendingDeadLetters(supabaseAdmin, {}));
    expect(first.delivered).toBe(1);
    expect(second.processed).toBe(0);
  });

  it("respeita o limite máximo por execução", async () => {
    const { supabaseAdmin } = makeDb(
      Array.from({ length: 5 }, (_, i) => pending({ id: `4444444${i}-4444-4444-4444-444444444444` })),
    );
    const res = await run(replayPendingDeadLetters(supabaseAdmin, { max: 2 }));
    expect(res.processed).toBe(2);
  });
});

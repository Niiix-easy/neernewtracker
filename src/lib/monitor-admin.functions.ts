/**
 * Server functions para o admin gerenciar o monitor de duplicatas do
 * webhook Stripe e inspecionar `stripe_webhook_deliveries`.
 *
 * Todas exigem admin (checagem via `has_role` no `context.supabase` do
 * usuário autenticado). Só depois disso o `supabaseAdmin` é usado.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error || !data) throw new Error("Forbidden");
}

/* ─────────── deliveries listing ─────────── */

const listSchema = z.object({
  limit: z.number().int().min(1).max(1000).default(100),
  outcome: z.enum(["processed", "duplicate", "failed", "all"]).default("all"),
  env: z.enum(["sandbox", "live", "all"]).default("all"),
  source: z.enum(["real", "mock", "all"]).default("all"),
  duplicateOnly: z.boolean().default(false),
  correlationIdPrefix: z.string().max(80).optional(),
  eventIdPrefix: z.string().max(80).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  sortBy: z.enum(["created_at", "outcome", "env", "source", "event_type"]).default("created_at"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

export const listStripeDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => listSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q = (supabaseAdmin as any)
      .from("stripe_webhook_deliveries")
      .select("id, correlation_id, stripe_event_id, event_type, env, source, outcome, duplicate, error, headers, metadata, created_at")
      .order(data.sortBy, { ascending: data.sortDir === "asc" })
      .limit(data.limit);
    if (data.outcome !== "all") q = q.eq("outcome", data.outcome);
    if (data.env !== "all") q = q.eq("env", data.env);
    if (data.source !== "all") q = q.eq("source", data.source);
    if (data.duplicateOnly) q = q.eq("duplicate", true);
    if (data.correlationIdPrefix) q = q.like("correlation_id", `${data.correlationIdPrefix}%`);
    if (data.eventIdPrefix) q = q.like("stripe_event_id", `${data.eventIdPrefix}%`);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    const { data: rows, error } = await q;
    if (error) throw error;
    return { rows: rows ?? [] };
  });

const detailSchema = z.object({ id: z.string().uuid() });

export const getStripeDeliveryDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => detailSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = supabaseAdmin as any;
    const { data: delivery, error } = await admin
      .from("stripe_webhook_deliveries")
      .select("*")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw error;
    if (!delivery) throw new Error("Delivery not found");

    let subscriptionEvent: any = null;
    if (delivery.stripe_event_id) {
      const { data: se } = await admin
        .from("subscription_events")
        .select("id, event_type, status, plan_slug, amount_cents, currency, reason, duplicate, stripe_customer_id, stripe_subscription_id, raw, created_at")
        .eq("stripe_event_id", delivery.stripe_event_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      subscriptionEvent = se ?? null;
    }

    let relatedEvents: any[] = [];
    if (delivery.correlation_id) {
      const { data: we } = await admin
        .from("webhook_events")
        .select("id, provider, kind, message, ip, occurred_at, correlation_id")
        .eq("correlation_id", delivery.correlation_id)
        .order("occurred_at", { ascending: false })
        .limit(20);
      relatedEvents = we ?? [];
    }

    // Auditoria de reprocessamento (inclui histórico de auto-retry por tentativa).
    const { data: audit } = await admin
      .from("admin_sensitive_audit")
      .select("id, actor_id, details, payload, created_at")
      .eq("action", "stripe_delivery_reprocess")
      .contains("payload", { originalDeliveryId: delivery.id })
      .order("created_at", { ascending: false })
      .limit(50);

    return { delivery, subscriptionEvent, relatedEvents, reprocessAudit: audit ?? [] };
  });


/* ─────────── monitor settings ─────────── */

export const getMonitorSettings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (supabaseAdmin as any)
      .from("monitor_settings")
      .select("duplicate_window, duplicate_threshold, monitor_shared_secret, updated_at, updated_by")
      .eq("id", 1)
      .maybeSingle();
    if (error) throw error;
    return {
      duplicate_window: data?.duplicate_window ?? 200,
      duplicate_threshold: Number(data?.duplicate_threshold ?? 0.25),
      has_secret: !!data?.monitor_shared_secret,
      secret_preview: data?.monitor_shared_secret
        ? `${String(data.monitor_shared_secret).slice(0, 4)}••••${String(data.monitor_shared_secret).slice(-2)}`
        : null,
      updated_at: data?.updated_at ?? null,
      updated_by: data?.updated_by ?? null,
    };
  });

const settingsSchema = z.object({
  duplicate_window: z.number().int().min(10).max(5000),
  duplicate_threshold: z.number().min(0).max(1),
  monitor_shared_secret: z
    .string()
    .min(16, "Use pelo menos 16 caracteres")
    .max(200)
    .regex(/^[A-Za-z0-9._~\-+/=]+$/, "Somente caracteres URL-safe")
    .optional()
    .or(z.literal("")),
});

export const setMonitorSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => settingsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = supabaseAdmin as any;

    // Snapshot antes (para diff no audit log)
    const { data: before } = await admin
      .from("monitor_settings")
      .select("duplicate_window, duplicate_threshold, monitor_shared_secret")
      .eq("id", 1)
      .maybeSingle();

    const patch: Record<string, unknown> = {
      duplicate_window: data.duplicate_window,
      duplicate_threshold: data.duplicate_threshold,
      updated_at: new Date().toISOString(),
      updated_by: (context as any).userId,
    };
    const secretChanged = !!(data.monitor_shared_secret && data.monitor_shared_secret.length > 0);
    if (secretChanged) patch.monitor_shared_secret = data.monitor_shared_secret;

    const { error } = await admin.from("monitor_settings").update(patch).eq("id", 1);
    if (error) throw error;

    // Diff (nunca grava o segredo em claro — apenas indicação e prefixo/sufixo)
    const changed: Record<string, { before: unknown; after: unknown }> = {};
    if (!before || Number(before.duplicate_window) !== data.duplicate_window) {
      changed.duplicate_window = { before: before?.duplicate_window ?? null, after: data.duplicate_window };
    }
    if (!before || Number(before.duplicate_threshold) !== data.duplicate_threshold) {
      changed.duplicate_threshold = { before: before?.duplicate_threshold ?? null, after: data.duplicate_threshold };
    }
    if (secretChanged) {
      const s = data.monitor_shared_secret!;
      const preview = `${s.slice(0, 4)}••••${s.slice(-2)}`;
      changed.monitor_shared_secret = {
        before: before?.monitor_shared_secret ? "•••• (rotacionado)" : null,
        after: preview,
      };
    }

    if (Object.keys(changed).length > 0) {
      await admin.from("admin_sensitive_audit").insert({
        action: "monitor_settings_update",
        actor_id: (context as any).userId,
        route: "/admin/duplicate-monitor",
        target: "monitor_settings#1",
        details: Object.keys(changed).join(","),
        payload: { changed } as never,
      });
    }

    return { ok: true, changed: Object.keys(changed) };
  });

export const listMonitorSettingsAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ limit: z.number().int().min(1).max(500).default(50) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: rows, error } = await (supabaseAdmin as any)
      .from("admin_sensitive_audit")
      .select("id, action, actor_id, actor_email, route, target, details, payload, created_at")
      .eq("action", "monitor_settings_update")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) throw error;
    return { rows: rows ?? [] };
  });

export const runDuplicateCheck = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => z.object({ correlationIdPrefix: z.string().max(80).optional() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { checkDuplicateRate } = await import("@/lib/duplicate-rate-monitor.server");
    const result = await checkDuplicateRate({ correlationIdPrefix: data.correlationIdPrefix });
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      await (supabaseAdmin as any).from("monitor_check_runs").insert({
        actor_id: (context as any).userId,
        window_evaluated: result.window,
        duplicates: result.duplicates,
        rate: result.rate,
        threshold: result.threshold,
        triggered: result.triggered,
        correlation_filter: result.correlationFilter ?? null,
        sample_event_ids: result.sampleEventIds,
        sample_correlation_ids: result.sampleCorrelationIds,
      });
    } catch (e) {
      console.error("[runDuplicateCheck] persist error:", e);
    }
    return result;
  });

export const getMonitorRunSummary = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const admin = supabaseAdmin as any;
    const { data: last } = await admin
      .from("monitor_check_runs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data: recent } = await admin
      .from("monitor_check_runs")
      .select("triggered, duplicates, window_evaluated")
      .gte("created_at", since);
    const runs24h = recent?.length ?? 0;
    const triggered24h = (recent ?? []).filter((r: any) => r.triggered).length;
    return { last: last ?? null, runs24h, triggered24h };
  });

/* ─────────── monitor_check_runs history ─────────── */

const runsSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  status: z.enum(["all", "triggered", "ok"]).default("all"),
  /**
   * Busca livre por correlation id — casa tanto contra `correlation_filter`
   * (prefixo persistido na tabela) quanto contra qualquer item de
   * `sample_correlation_ids`. Extraído para eu conseguir "puxar o run que
   * viu esse caso específico" sem ter que abrir cada linha.
   */
  correlationSearch: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).max(100_000).default(0),
});

export const listMonitorCheckRuns = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => runsSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    let q = admin
      .from("monitor_check_runs")
      .select("id, actor_id, window_evaluated, duplicates, rate, threshold, triggered, correlation_filter, sample_event_ids, sample_correlation_ids, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.status === "triggered") q = q.eq("triggered", true);
    else if (data.status === "ok") q = q.eq("triggered", false);
    if (data.correlationSearch && data.correlationSearch.length > 0) {
      const needle = data.correlationSearch;
      // Postgres arrays: usa `cs` (contains) contra array e ilike no prefixo.
      // OR combinado: correlation_filter ILIKE %needle% OU sample_correlation_ids
      // contém uma string que começa com needle (aproximação, evita quebras
      // de tipagem do PostgREST — text[] só aceita contains exato).
      q = q.or(
        `correlation_filter.ilike.%${needle}%,sample_correlation_ids.cs.{${needle}}`,
      );
    }
    const { data: rows, error, count } = await q;
    if (error) throw error;
    return { rows: rows ?? [], total: count ?? 0, limit: data.limit, offset: data.offset };
  });

/* ─────────── monitor run details ─────────── */

const runDetailsSchema = z.object({ runId: z.string().uuid() });

export const getMonitorRunDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => runDetailsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    const { data: run, error } = await admin
      .from("monitor_check_runs")
      .select("*")
      .eq("id", data.runId)
      .maybeSingle();
    if (error) throw error;
    if (!run) throw new Error("Run não encontrada");

    // Aproxima "as entregas que o check avaliou" pegando as últimas
    // window_evaluated entregas anteriores ao created_at do run, aplicando o
    // correlation_filter quando existir. Cobre o caso real (o check lê nessa
    // mesma ordem) sem exigir uma tabela extra de join.
    let dq = admin
      .from("stripe_webhook_deliveries")
      .select("id, correlation_id, stripe_event_id, event_type, env, source, outcome, duplicate, error, created_at")
      .lte("created_at", run.created_at)
      .order("created_at", { ascending: false })
      .limit(Math.min(Math.max(run.window_evaluated ?? 100, 1), 500));
    if (run.correlation_filter) dq = dq.like("correlation_id", `${run.correlation_filter}%`);
    const { data: deliveries, error: dErr } = await dq;
    if (dErr) throw dErr;

    const list = deliveries ?? [];
    const sampleIds = new Set<string>(run.sample_event_ids ?? []);
    const enriched = list.map((row: any) => ({
      ...row,
      is_sample: !!(row.stripe_event_id && sampleIds.has(row.stripe_event_id)),
    }));

    return { run, deliveries: enriched };
  });


/* ─────────── reprocess failed delivery ─────────── */

const reprocessSchema = z.object({
  id: z.string().uuid(),
  force: z.boolean().default(false),
  reason: z.string().trim().max(500).optional(),
});

/**
 * Verifica se a delivery já foi reprocessada com sucesso antes. Consulta
 * `admin_sensitive_audit` filtrando por action e originalDeliveryId no
 * payload. Retorna a última entrada de auditoria de reprocesso (se houver).
 * Extraído para poder ser testado sem tocar Stripe/Supabase reais.
 */
export async function findPriorReprocess(admin: any, deliveryId: string) {
  const { data, error } = await admin
    .from("admin_sensitive_audit")
    .select("id, actor_id, payload, details, created_at")
    .eq("action", "stripe_delivery_reprocess")
    .contains("payload", { originalDeliveryId: deliveryId })
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) return null;
  return data ?? null;
}

export const reprocessStripeDelivery = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => reprocessSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    const { data: delivery, error: dErr } = await admin
      .from("stripe_webhook_deliveries")
      .select("id, stripe_event_id, event_type, env, outcome, correlation_id")
      .eq("id", data.id)
      .maybeSingle();
    if (dErr) throw dErr;
    if (!delivery) throw new Error("Delivery não encontrada");
    if (!delivery.stripe_event_id) throw new Error("Delivery sem stripe_event_id — não é possível reprocessar");

    // Idempotência: se já houver auditoria de reprocesso desta delivery,
    // exigir `force:true` para evitar disparo acidental duplo (double-click,
    // aba aberta, etc.).
    const prior = await findPriorReprocess(admin, delivery.id);
    if (prior && !data.force) {
      return {
        ok: false as const,
        alreadyReprocessed: true as const,
        priorCorrelationId: (prior.payload as any)?.newCorrelationId ?? null,
        priorAt: prior.created_at,
      };
    }

    const { data: se } = await admin
      .from("subscription_events")
      .select("raw, event_type")
      .eq("stripe_event_id", delivery.stripe_event_id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const { newCorrelationId, reportStripeWebhook } = await import("@/lib/stripe-webhook-telemetry.server");
    const correlationId = newCorrelationId("swh_replay");

    if (!se?.raw) {
      await reportStripeWebhook({
        correlationId,
        eventId: delivery.stripe_event_id,
        eventType: delivery.event_type ?? "unknown",
        env: delivery.env as any,
        source: "mock",
        outcome: "failed",
        error: "no_payload_stored",
        metadata: {
          reason: "reprocess_no_payload",
          originalDeliveryId: delivery.id,
          originalCorrelationId: delivery.correlation_id,
        },
      });
      throw new Error("Sem payload em subscription_events.raw — reprocessamento não possível");
    }

    const event = {
      id: delivery.stripe_event_id,
      type: delivery.event_type ?? se.event_type ?? "unknown",
      data: { object: se.raw as Record<string, unknown> },
    };

    await admin.from("admin_sensitive_audit").insert({
      action: "stripe_delivery_reprocess",
      actor_id: (context as any).userId,
      route: "/admin/stripe-deliveries",
      target: `stripe_webhook_deliveries#${delivery.id}`,
      details: `${delivery.stripe_event_id}${data.force ? " (force)" : ""}${data.reason ? ` — ${data.reason.slice(0, 80)}` : ""}`,
      payload: {
        originalDeliveryId: delivery.id,
        originalOutcome: delivery.outcome,
        originalCorrelationId: delivery.correlation_id,
        newCorrelationId: correlationId,
        force: data.force,
        reason: data.reason ?? null,
        priorReprocessAt: prior?.created_at ?? null,
      } as never,
    });

    try {
      const { processStripeWebhookEvent } = await import("@/lib/stripe-webhook-handler");
      await processStripeWebhookEvent(event as any, delivery.env as any, admin);
      await reportStripeWebhook({
        correlationId,
        eventId: event.id,
        eventType: event.type,
        env: delivery.env as any,
        source: "mock",
        outcome: "processed",
        metadata: {
          reason: "manual_reprocess",
          adminReason: data.reason ?? null,
          originalDeliveryId: delivery.id,
          originalCorrelationId: delivery.correlation_id,
          originalOutcome: delivery.outcome,
        },
      });
      return { ok: true as const, correlationId, outcome: "processed" as const };
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      await reportStripeWebhook({
        correlationId,
        eventId: event.id,
        eventType: event.type,
        env: delivery.env as any,
        source: "mock",
        outcome: "failed",
        error: message,
        metadata: {
          reason: "manual_reprocess_failed",
          originalDeliveryId: delivery.id,
          originalCorrelationId: delivery.correlation_id,
        },
      });
      return { ok: false as const, correlationId, outcome: "failed" as const, error: message };
    }
  });


/* ─────────── three-scenario webhook probe ─────────── */

type ScenarioResult = {
  scenario: "valid" | "invalid_signature" | "duplicate";
  correlationId: string;
  status: number;
  expected: number;
  ok: boolean;
  message: string;
};

async function signStripePayload(body: string, secret: string): Promise<string> {
  const ts = Math.floor(Date.now() / 1000).toString();
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${body}`));
  const hex = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");
  return `t=${ts},v1=${hex}`;
}

export const testWebhookScenarios = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const { newCorrelationId } = await import("@/lib/stripe-webhook-telemetry.server");
    const secret = process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET;
    const origin =
      process.env.PUBLIC_APP_URL ??
      process.env.VITE_APP_URL ??
      "http://localhost:8080";

    if (!secret) {
      const cid = newCorrelationId("swh_probe");
      return {
        results: [
          { scenario: "valid", correlationId: cid, status: 0, expected: 200, ok: false, message: "PAYMENTS_SANDBOX_WEBHOOK_SECRET não configurado" },
          { scenario: "invalid_signature", correlationId: cid, status: 0, expected: 400, ok: false, message: "PAYMENTS_SANDBOX_WEBHOOK_SECRET não configurado" },
          { scenario: "duplicate", correlationId: cid, status: 0, expected: 200, ok: false, message: "PAYMENTS_SANDBOX_WEBHOOK_SECRET não configurado" },
        ] as ScenarioResult[],
      };
    }

    const url = `${origin}/api/public/payments/webhook?env=sandbox`;
    const results: ScenarioResult[] = [];

    async function run(scenario: ScenarioResult["scenario"], event: any, sig: string, expected: number): Promise<ScenarioResult> {
      const correlationId = newCorrelationId("swh_probe");
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": sig,
            "x-test-correlation-id": correlationId,
          },
          body: JSON.stringify(event),
        });
        const returned = res.headers.get("x-correlation-id") ?? correlationId;
        return {
          scenario,
          correlationId: returned,
          status: res.status,
          expected,
          ok: res.status === expected,
          message: res.status === expected
            ? "Status conforme esperado"
            : `Esperado ${expected}, recebido ${res.status}`,
        };
      } catch (e) {
        return {
          scenario, correlationId, status: 0, expected, ok: false,
          message: `Falha ao conectar: ${(e as Error).message}`,
        };
      }
    }

    // 1) Assinatura válida — evento sintético "ping" que o handler ignora
    const validEvent = {
      id: `evt_probe_valid_${Date.now()}`,
      type: "ping",
      data: { object: { probe: "valid" } },
    };
    const validBody = JSON.stringify(validEvent);
    const validSig = await signStripePayload(validBody, secret);
    // Precisamos assinar o body EXATO que enviamos; então repetimos JSON.stringify no fetch para preservar bytes.
    // (Passamos `event` por conveniência; o teste garante que os bytes batem.)
    results.push(await (async () => {
      const correlationId = newCorrelationId("swh_probe");
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": validSig,
            "x-test-correlation-id": correlationId,
          },
          body: validBody,
        });
        return {
          scenario: "valid" as const,
          correlationId: res.headers.get("x-correlation-id") ?? correlationId,
          status: res.status,
          expected: 200,
          ok: res.status === 200,
          message: res.status === 200 ? "Endpoint aceitou a assinatura." : `Esperado 200, recebeu ${res.status}`,
        };
      } catch (e) {
        return { scenario: "valid" as const, correlationId, status: 0, expected: 200, ok: false, message: `Falha: ${(e as Error).message}` };
      }
    })());

    // 2) Assinatura inválida — mesma payload, HMAC tampered
    const badSig = validSig.replace(/v1=[0-9a-f]+/, "v1=" + "0".repeat(64));
    results.push(await run("invalid_signature", validEvent, badSig, 400));

    // 3) Payload duplicado — reenvia o mesmo event.id assinado com timestamp novo
    const dupEvent = validEvent; // mesmo id!
    const dupBody = JSON.stringify(dupEvent);
    const dupSig = await signStripePayload(dupBody, secret);
    results.push(await (async () => {
      const correlationId = newCorrelationId("swh_probe");
      try {
        const res = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "stripe-signature": dupSig,
            "x-test-correlation-id": correlationId,
          },
          body: dupBody,
        });
        const bodyText = await res.text().catch(() => "");
        const isDup = /"duplicate"\s*:\s*true/.test(bodyText);
        return {
          scenario: "duplicate" as const,
          correlationId: res.headers.get("x-correlation-id") ?? correlationId,
          status: res.status,
          expected: 200,
          ok: res.status === 200 && isDup,
          message: res.status === 200
            ? isDup ? "Endpoint reconheceu como duplicata (200)." : "Status 200 mas duplicate=false — evento não estava em subscription_events."
            : `Esperado 200, recebeu ${res.status}`,
        };
      } catch (e) {
        return { scenario: "duplicate" as const, correlationId, status: 0, expected: 200, ok: false, message: `Falha: ${(e as Error).message}` };
      }
    })());

    return { results };
  });

const stripeCredsSchema = z.object({
  apiKey: z.string().min(8).max(200).optional().or(z.literal("")),
  webhookSecret: z.string().min(8).max(200).optional().or(z.literal("")),
});

export const validateStripeLiveCredentials = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => stripeCredsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const out: {
      apiKey: { ok: boolean; message: string };
      webhookSecret: { ok: boolean; message: string };
    } = {
      apiKey: { ok: false, message: "não informado" },
      webhookSecret: { ok: false, message: "não informado" },
    };

    if (data.apiKey) {
      if (!/^sk_live_[A-Za-z0-9]{16,}$/.test(data.apiKey)) {
        out.apiKey = { ok: false, message: "formato inválido — esperado sk_live_..." };
      } else {
        try {
          const res = await fetch("https://api.stripe.com/v1/balance", {
            headers: { Authorization: `Bearer ${data.apiKey}` },
          });
          if (res.ok) out.apiKey = { ok: true, message: "chave válida (Stripe respondeu 200)" };
          else if (res.status === 401) out.apiKey = { ok: false, message: "Stripe recusou a chave (401)" };
          else out.apiKey = { ok: false, message: `Stripe retornou ${res.status}` };
        } catch (e) {
          out.apiKey = { ok: false, message: `falha ao conectar: ${(e as Error).message}` };
        }
      }
    }

    if (data.webhookSecret) {
      if (!/^whsec_[A-Za-z0-9]{16,}$/.test(data.webhookSecret)) {
        out.webhookSecret = { ok: false, message: "formato inválido — esperado whsec_..." };
      } else {
        out.webhookSecret = { ok: true, message: "formato válido (verificação real ocorre no primeiro evento)" };
      }
    }
    return out;
  });

export const testWebhookValidation = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const { newCorrelationId } = await import("@/lib/stripe-webhook-telemetry.server");
    const correlationId = newCorrelationId("swh_test");

    const origin =
      process.env.PUBLIC_APP_URL ??
      process.env.VITE_APP_URL ??
      "http://localhost:8080";

    const token = process.env.STRIPE_WEBHOOK_MOCK_TOKEN;
    if (!token) {
      return {
        status: 0,
        correlationId,
        ok: false,
        message: "STRIPE_WEBHOOK_MOCK_TOKEN não configurado — habilite o modo mock para testar aqui.",
      };
    }
    const payload = {
      id: `evt_test_${correlationId}`,
      type: "ping",
      data: { object: { probe: true, correlationId } },
    };
    try {
      const res = await fetch(`${origin}/api/public/payments/webhook-mock`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-mock-token": token,
          "x-test-correlation-id": correlationId,
        },
        body: JSON.stringify(payload),
      });
      const returnedId = res.headers.get("x-correlation-id") ?? correlationId;
      const bodyText = await res.text().catch(() => "");
      return {
        status: res.status,
        correlationId: returnedId,
        ok: res.status === 200,
        message: res.status === 200
          ? "Endpoint respondeu 200 (assinatura válida)."
          : res.status === 401
            ? "Endpoint respondeu 401 (token inválido)."
            : `Endpoint respondeu ${res.status}.`,
        body: bodyText.slice(0, 400),
      };
    } catch (e) {
      return {
        status: 0,
        correlationId,
        ok: false,
        message: `falha ao conectar: ${(e as Error).message}`,
      };
    }
  });

/* ─────────── batch reprocess Stripe deliveries ─────────── */

const batchReprocessSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50),
  force: z.boolean().default(false),
});

/**
 * Reprocessa uma lista de entregas em série (respeitando a idempotência
 * por entrega). Cada item retorna seu próprio status para eu montar um
 * relatório na UI — o loop não aborta em falha isolada.
 */
export const reprocessStripeDeliveriesBatch = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => batchReprocessSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { newCorrelationId, reportStripeWebhook } = await import("@/lib/stripe-webhook-telemetry.server");

    const results: Array<{
      id: string;
      ok: boolean;
      skipped?: boolean;
      alreadyReprocessed?: boolean;
      priorAt?: string | null;
      correlationId?: string;
      outcome?: "processed" | "failed";
      error?: string;
    }> = [];

    for (const id of data.ids) {
      const { data: delivery, error: dErr } = await admin
        .from("stripe_webhook_deliveries")
        .select("id, stripe_event_id, event_type, env, outcome, correlation_id")
        .eq("id", id)
        .maybeSingle();
      if (dErr || !delivery) {
        results.push({ id, ok: false, error: dErr?.message ?? "delivery não encontrada" });
        continue;
      }
      if (!delivery.stripe_event_id) {
        results.push({ id, ok: false, error: "sem stripe_event_id" });
        continue;
      }

      const prior = await findPriorReprocess(admin, id);
      if (prior && !data.force) {
        results.push({
          id,
          ok: false,
          alreadyReprocessed: true,
          priorAt: prior.created_at,
          skipped: true,
        });
        continue;
      }

      const { data: se } = await admin
        .from("subscription_events")
        .select("raw, event_type")
        .eq("stripe_event_id", delivery.stripe_event_id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      const correlationId = newCorrelationId("swh_replay");
      if (!se?.raw) {
        await reportStripeWebhook({
          correlationId,
          eventId: delivery.stripe_event_id,
          eventType: delivery.event_type ?? "unknown",
          env: delivery.env as any,
          source: "mock",
          outcome: "failed",
          error: "no_payload_stored",
          metadata: { reason: "batch_reprocess_no_payload", originalDeliveryId: id },
        });
        results.push({ id, ok: false, correlationId, error: "sem payload" });
        continue;
      }

      const event = {
        id: delivery.stripe_event_id,
        type: delivery.event_type ?? se.event_type ?? "unknown",
        data: { object: se.raw as Record<string, unknown> },
      };

      await admin.from("admin_sensitive_audit").insert({
        action: "stripe_delivery_reprocess",
        actor_id: (context as any).userId,
        route: "/admin/stripe-deliveries",
        target: `stripe_webhook_deliveries#${id}`,
        details: `${delivery.stripe_event_id}${data.force ? " (force,batch)" : " (batch)"}`,
        payload: {
          originalDeliveryId: id,
          originalOutcome: delivery.outcome,
          originalCorrelationId: delivery.correlation_id,
          newCorrelationId: correlationId,
          force: data.force,
          batch: true,
          priorReprocessAt: prior?.created_at ?? null,
        } as never,
      });

      try {
        const { processStripeWebhookEvent } = await import("@/lib/stripe-webhook-handler");
        await processStripeWebhookEvent(event as any, delivery.env as any, admin);
        await reportStripeWebhook({
          correlationId,
          eventId: event.id,
          eventType: event.type,
          env: delivery.env as any,
          source: "mock",
          outcome: "processed",
          metadata: {
            reason: "batch_reprocess",
            originalDeliveryId: id,
            originalCorrelationId: delivery.correlation_id,
          },
        });
        results.push({ id, ok: true, correlationId, outcome: "processed" });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        await reportStripeWebhook({
          correlationId,
          eventId: event.id,
          eventType: event.type,
          env: delivery.env as any,
          source: "mock",
          outcome: "failed",
          error: message,
          metadata: {
            reason: "batch_reprocess_failed",
            originalDeliveryId: id,
            originalCorrelationId: delivery.correlation_id,
          },
        });
        results.push({ id, ok: false, correlationId, outcome: "failed", error: message });
      }
    }

    const summary = {
      total: results.length,
      processed: results.filter((r) => r.outcome === "processed").length,
      failed: results.filter((r) => r.outcome === "failed").length,
      skipped: results.filter((r) => r.skipped).length,
    };
    return { results, summary };
  });

/* ─────────── consolidated action audit ─────────── */

const actionAuditSchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  /** filtro por ação — vazio = todas as ações administrativas relevantes */
  action: z.enum([
    "all",
    "stripe_delivery_reprocess",
    "monitor_settings_update",
    "duplicate_alert_threshold_update",
    "duplicate_alert_window_update",
    "monitor_shared_secret_update",
    "webhook_settings_update",
  ]).default("all"),
  actorSearch: z.string().trim().max(200).optional(),
  targetSearch: z.string().trim().max(200).optional(),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).max(100_000).default(0),
});

const AUDIT_ACTION_FILTER = [
  "stripe_delivery_reprocess",
  "monitor_settings_update",
  "duplicate_alert_threshold_update",
  "duplicate_alert_window_update",
  "monitor_shared_secret_update",
  "webhook_settings_update",
];

export const listActionAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => actionAuditSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    let q = admin
      .from("admin_sensitive_audit")
      .select("id, actor_id, action, route, target, details, payload, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);

    if (data.action === "all") q = q.in("action", AUDIT_ACTION_FILTER);
    else q = q.eq("action", data.action);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.actorSearch) q = q.ilike("actor_id", `%${data.actorSearch}%`);
    if (data.targetSearch) q = q.ilike("target", `%${data.targetSearch}%`);

    const { data: rows, error, count } = await q;
    if (error) throw error;
    return { rows: rows ?? [], total: count ?? 0, limit: data.limit, offset: data.offset };
  });

/* ─────────── Stripe LIVE config status ─────────── */

/**
 * Reporta se as credenciais LIVE estão presentes no runtime, sem revelar valores.
 * Usado no /admin/stripe-setup para bloquear/ avisar antes de testes reais.
 */
export const getStripeLiveConfigStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const apiKey = process.env.STRIPE_LIVE_API_KEY ?? "";
    const whSecret = process.env.PAYMENTS_LIVE_WEBHOOK_SECRET ?? "";
    const sandboxKey = process.env.STRIPE_SANDBOX_API_KEY ?? "";
    const sandboxWh = process.env.PAYMENTS_SANDBOX_WEBHOOK_SECRET ?? "";
    return {
      apiKey: {
        present: apiKey.length > 0,
        formatOk: /^sk_live_[A-Za-z0-9]{16,}$/.test(apiKey),
        preview: apiKey ? `${apiKey.slice(0, 8)}…${apiKey.slice(-4)}` : null,
      },
      webhookSecret: {
        present: whSecret.length > 0,
        formatOk: /^whsec_[A-Za-z0-9]{16,}$/.test(whSecret),
        preview: whSecret ? `${whSecret.slice(0, 6)}…${whSecret.slice(-4)}` : null,
      },
      sandbox: {
        apiKey: sandboxKey.length > 0,
        webhookSecret: sandboxWh.length > 0,
      },
      liveReady:
        apiKey.length > 0 &&
        whSecret.length > 0 &&
        /^sk_live_[A-Za-z0-9]{16,}$/.test(apiKey) &&
        /^whsec_[A-Za-z0-9]{16,}$/.test(whSecret),
    };
  });

/* ─────────── batch reprocess jobs (persistent) ─────────── */

async function reprocessOneDelivery(
  admin: any,
  id: string,
  force: boolean,
  actorId: string,
  batch: boolean,
) {
  const { newCorrelationId, reportStripeWebhook } = await import("@/lib/stripe-webhook-telemetry.server");

  const { data: delivery, error: dErr } = await admin
    .from("stripe_webhook_deliveries")
    .select("id, stripe_event_id, event_type, env, outcome, correlation_id")
    .eq("id", id)
    .maybeSingle();
  if (dErr || !delivery) {
    return { id, ok: false as const, error: dErr?.message ?? "delivery não encontrada" };
  }
  if (!delivery.stripe_event_id) {
    return { id, ok: false as const, error: "sem stripe_event_id" };
  }

  const prior = await findPriorReprocess(admin, id);
  if (prior && !force) {
    return {
      id,
      ok: false as const,
      alreadyReprocessed: true as const,
      skipped: true as const,
      priorAt: prior.created_at,
      priorCorrelationId: (prior.payload as any)?.newCorrelationId ?? null,
    };
  }

  const { data: se } = await admin
    .from("subscription_events")
    .select("raw, event_type")
    .eq("stripe_event_id", delivery.stripe_event_id)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const correlationId = newCorrelationId("swh_replay");
  if (!se?.raw) {
    await reportStripeWebhook({
      correlationId,
      eventId: delivery.stripe_event_id,
      eventType: delivery.event_type ?? "unknown",
      env: delivery.env as any,
      source: "mock",
      outcome: "failed",
      error: "no_payload_stored",
      metadata: { reason: batch ? "batch_reprocess_no_payload" : "reprocess_no_payload", originalDeliveryId: id },
    });
    return { id, ok: false as const, correlationId, outcome: "failed" as const, error: "sem payload" };
  }

  const event = {
    id: delivery.stripe_event_id,
    type: delivery.event_type ?? se.event_type ?? "unknown",
    data: { object: se.raw as Record<string, unknown> },
  };

  await admin.from("admin_sensitive_audit").insert({
    action: "stripe_delivery_reprocess",
    actor_id: actorId,
    route: "/admin/stripe-deliveries",
    target: `stripe_webhook_deliveries#${id}`,
    details: `${delivery.stripe_event_id}${force ? " (force)" : ""}${batch ? " (batch)" : ""}`,
    payload: {
      originalDeliveryId: id,
      originalOutcome: delivery.outcome,
      originalCorrelationId: delivery.correlation_id,
      newCorrelationId: correlationId,
      force,
      batch,
      priorReprocessAt: prior?.created_at ?? null,
    } as never,
  });

  try {
    const { processStripeWebhookEvent } = await import("@/lib/stripe-webhook-handler");
    await processStripeWebhookEvent(event as any, delivery.env as any, admin);
    await reportStripeWebhook({
      correlationId,
      eventId: event.id,
      eventType: event.type,
      env: delivery.env as any,
      source: "mock",
      outcome: "processed",
      metadata: {
        reason: batch ? "batch_reprocess" : "manual_reprocess",
        originalDeliveryId: id,
        originalCorrelationId: delivery.correlation_id,
      },
    });
    return { id, ok: true as const, correlationId, outcome: "processed" as const };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    await reportStripeWebhook({
      correlationId,
      eventId: event.id,
      eventType: event.type,
      env: delivery.env as any,
      source: "mock",
      outcome: "failed",
      error: message,
      metadata: {
        reason: batch ? "batch_reprocess_failed" : "manual_reprocess_failed",
        originalDeliveryId: id,
        originalCorrelationId: delivery.correlation_id,
      },
    });
    return { id, ok: false as const, correlationId, outcome: "failed" as const, error: message };
  }
}

const createJobSchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(50),
  force: z.boolean().default(false),
});

export const createBatchReprocessJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => createJobSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { data: job, error } = await admin
      .from("stripe_batch_reprocess_jobs")
      .insert({
        actor_id: (context as any).userId,
        ids: data.ids,
        force: data.force,
        total_count: data.ids.length,
        status: "running",
      })
      .select("id, ids, force, total_count, processed_count, status, results, created_at")
      .single();
    if (error) throw error;
    return { job };
  });

const processItemSchema = z.object({
  jobId: z.string().uuid(),
  deliveryId: z.string().uuid(),
});

export const processBatchJobItem = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => processItemSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    const { data: job, error: jErr } = await admin
      .from("stripe_batch_reprocess_jobs")
      .select("id, ids, force, results, processed_count, total_count, status")
      .eq("id", data.jobId)
      .maybeSingle();
    if (jErr || !job) throw new Error("Job não encontrado");
    if (job.status !== "running") return { alreadyDone: true, job };

    // Idempotência: se este delivery já tem resultado, não reprocessa.
    const existing = (job.results ?? []).find((r: any) => r.id === data.deliveryId);
    if (existing) return { skipped: true, result: existing, job };

    const result = await reprocessOneDelivery(
      admin,
      data.deliveryId,
      job.force,
      (context as any).userId,
      true,
    );

    const newResults = [...(job.results ?? []), result];
    const processedCount = newResults.length;
    const isDone = processedCount >= job.total_count;
    const summary = isDone
      ? {
          total: newResults.length,
          processed: newResults.filter((r: any) => r.outcome === "processed").length,
          failed: newResults.filter((r: any) => r.outcome === "failed" || (!r.ok && !r.skipped)).length,
          skipped: newResults.filter((r: any) => r.skipped).length,
        }
      : null;

    const { data: updated, error: uErr } = await admin
      .from("stripe_batch_reprocess_jobs")
      .update({
        results: newResults,
        processed_count: processedCount,
        status: isDone ? "done" : "running",
        summary,
        updated_at: new Date().toISOString(),
        finished_at: isDone ? new Date().toISOString() : null,
      })
      .eq("id", data.jobId)
      .select("*")
      .single();
    if (uErr) throw uErr;

    return { result, job: updated };
  });

const jobIdSchema = z.object({ jobId: z.string().uuid() });

export const getBatchReprocessJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => jobIdSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: job, error } = await (supabaseAdmin as any)
      .from("stripe_batch_reprocess_jobs")
      .select("*")
      .eq("id", data.jobId)
      .maybeSingle();
    if (error) throw error;
    return { job };
  });

export const listActiveBatchReprocessJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const since = new Date(Date.now() - 24 * 3600_000).toISOString();
    const { data, error } = await (supabaseAdmin as any)
      .from("stripe_batch_reprocess_jobs")
      .select("id, status, processed_count, total_count, created_at, updated_at, force")
      .eq("actor_id", (context as any).userId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(10);
    if (error) throw error;
    return { jobs: data ?? [] };
  });

const cancelJobSchema = z.object({ jobId: z.string().uuid() });

export const cancelBatchReprocessJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => cancelJobSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { error } = await (supabaseAdmin as any)
      .from("stripe_batch_reprocess_jobs")
      .update({ status: "canceled", finished_at: new Date().toISOString() })
      .eq("id", data.jobId)
      .eq("status", "running");
    if (error) throw error;
    return { ok: true };
  });

/* ─────────── which deliveries already have a prior reprocess ─────────── */

const idsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

/**
 * Retorna, para uma lista de delivery ids, quais deles já têm auditoria de
 * reprocesso anterior. UI usa pra filtrar por "reprocessadas / não
 * reprocessadas" sem ter que abrir cada linha.
 */
export const listReprocessedDeliveryIds = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => idsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    // Busca todas as auditorias de reprocesso e filtra em memória pelos ids solicitados
    // (contains sobre JSONB não aceita OR de N chaves via PostgREST).
    const found = new Set<string>();
    for (const id of data.ids) {
      const { data: row } = await admin
        .from("admin_sensitive_audit")
        .select("id")
        .eq("action", "stripe_delivery_reprocess")
        .contains("payload", { originalDeliveryId: id })
        .limit(1)
        .maybeSingle();
      if (row) found.add(id);
    }
    return { reprocessedIds: Array.from(found) };
  });

/* ─────────── batch reprocess jobs history (full) ─────────── */

const jobsHistorySchema = z.object({
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  status: z.enum(["all", "running", "done", "canceled"]).default("all"),
  eventIdPrefix: z.string().trim().max(80).optional(),
  limit: z.number().int().min(1).max(200).default(50),
  offset: z.number().int().min(0).max(100_000).default(0),
});

export const listBatchReprocessJobsHistory = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => jobsHistorySchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    // Se filtro por stripe_event_id: descobrir delivery ids que casam com o prefixo
    // e depois listar jobs cujo array `ids` sobreponha com esses delivery ids.
    let restrictIds: string[] | null = null;
    if (data.eventIdPrefix) {
      const { data: matched } = await admin
        .from("stripe_webhook_deliveries")
        .select("id")
        .like("stripe_event_id", `${data.eventIdPrefix}%`)
        .limit(500);
      restrictIds = (matched ?? []).map((r: any) => r.id);
      if (restrictIds!.length === 0) {
        return { rows: [], total: 0, limit: data.limit, offset: data.offset };
      }
    }

    let q = admin
      .from("stripe_batch_reprocess_jobs")
      .select("id, actor_id, ids, results, force, total_count, processed_count, status, summary, created_at, updated_at, finished_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.status !== "all") q = q.eq("status", data.status);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (restrictIds) q = q.overlaps("ids", restrictIds);
    const { data: rows, error, count } = await q;
    if (error) throw error;
    return { rows: rows ?? [], total: count ?? 0, limit: data.limit, offset: data.offset };
  });

/**
 * Retorna, para um job específico, o dataset consolidado por delivery:
 * delivery completa (headers/metadata), subscription_event correspondente e
 * toda a auditoria de reprocesso (inclusive tentativas de auto-retry).
 * Usado para exportar CSV/JSON detalhado de auditoria por lote.
 */
const consolidatedSchema = z.object({ jobId: z.string().uuid() });
export const getBatchJobConsolidated = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => consolidatedSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const { data: job, error } = await admin
      .from("stripe_batch_reprocess_jobs")
      .select("*")
      .eq("id", data.jobId)
      .maybeSingle();
    if (error) throw error;
    if (!job) throw new Error("Job não encontrado");

    const ids: string[] = job.ids ?? [];
    if (ids.length === 0) return { job, items: [] };

    const [{ data: deliveries }, { data: audit }] = await Promise.all([
      admin
        .from("stripe_webhook_deliveries")
        .select("id, stripe_event_id, event_type, env, source, outcome, duplicate, error, headers, metadata, correlation_id, created_at")
        .in("id", ids),
      admin
        .from("admin_sensitive_audit")
        .select("id, actor_id, details, payload, created_at")
        .eq("action", "stripe_delivery_reprocess")
        .in("target", ids.map((id) => `stripe_webhook_deliveries#${id}`))
        .order("created_at", { ascending: false }),
    ]);

    const auditByDelivery = new Map<string, any[]>();
    for (const a of audit ?? []) {
      const pid = (a.payload as any)?.originalDeliveryId;
      if (!pid) continue;
      if (!auditByDelivery.has(pid)) auditByDelivery.set(pid, []);
      auditByDelivery.get(pid)!.push(a);
    }
    const dByid = new Map<string, any>();
    for (const d of deliveries ?? []) dByid.set(d.id, d);

    const results = (job.results ?? []) as any[];
    const items = ids.map((id) => ({
      delivery_id: id,
      delivery: dByid.get(id) ?? null,
      result: results.find((r) => r.id === id) ?? null,
      audit: auditByDelivery.get(id) ?? [],
    }));

    return { job, items };
  });

/* ─────────── auto retry with exponential backoff ─────────── */

const autoRetrySchema = z.object({
  ids: z.array(z.string().uuid()).min(1).max(10),
  maxAttempts: z.number().int().min(1).max(5).default(3),
  baseDelayMs: z.number().int().min(100).max(5000).default(500),
});

/**
 * Retry automático com backoff exponencial para entregas que falharam.
 * Cada item tenta até `maxAttempts` vezes (força reprocesso a partir da 2ª
 * pra evitar bloqueio por idempotência). Bounded a 10 itens × 5 tentativas
 * pra caber no orçamento de execução do worker.
 */
export const autoRetryFailedDeliveries = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => autoRetrySchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;
    const actorId = (context as any).userId;

    const results: Array<{
      id: string;
      attempts: number;
      finalOk: boolean;
      finalCorrelationId?: string;
      finalError?: string;
      history: Array<{ attempt: number; ok: boolean; correlationId?: string; error?: string; delayMs: number }>;
    }> = [];

    for (const id of data.ids) {
      const history: Array<{ attempt: number; ok: boolean; skipped?: boolean; correlationId?: string; error?: string; delayMs: number; at: string }> = [];
      let finalOk = false;
      let finalCorrelationId: string | undefined;
      let finalError: string | undefined;

      for (let attempt = 1; attempt <= data.maxAttempts; attempt++) {
        // Backoff exponencial ANTES de tentativas > 1 (500ms, 1s, 2s, 4s…)
        const delayMs = attempt === 1 ? 0 : data.baseDelayMs * Math.pow(2, attempt - 2);
        if (delayMs > 0) await new Promise((res) => setTimeout(res, delayMs));

        // Idempotência por delivery_id: attempt 1 sempre com force=false pra
        // curto-circuitar em auditoria anterior; tentativas seguintes usam
        // force=true (o próprio retry já é intencional).
        const r = await reprocessOneDelivery(admin, id, attempt > 1, actorId, false);
        const ok = "ok" in r && r.ok === true;
        const skipped = "skipped" in r && r.skipped === true;
        const cid = (r as any).correlationId ?? (r as any).priorCorrelationId;
        const err = (r as any).error;
        const at = new Date().toISOString();
        history.push({ attempt, ok, skipped, correlationId: cid, error: err, delayMs, at });

        // Auditoria por tentativa — permite a UI listar cada tentativa em
        // /admin/audit-actions com delivery_id + tentativa + erro + timestamp.
        await admin.from("admin_sensitive_audit").insert({
          action: "stripe_delivery_reprocess",
          actor_id: actorId,
          route: "/admin/stripe-deliveries",
          target: `stripe_webhook_deliveries#${id}`,
          details: `auto_retry attempt=${attempt} ${ok ? "ok" : skipped ? "skipped" : "fail"}`,
          payload: {
            originalDeliveryId: id,
            autoRetry: true,
            attempt,
            ok,
            skipped,
            correlationId: cid,
            error: err,
            delayMs,
          } as never,
        });

        if (ok) {
          finalOk = true;
          finalCorrelationId = cid;
          break;
        }
        if (skipped) {
          // Idempotência: já reprocessado antes → não conta como falha, evita
          // reprocessamento duplicado mesmo em cliques em sequência / F5.
          finalOk = true;
          finalCorrelationId = cid;
          break;
        }
        finalError = err;
        finalCorrelationId = cid;
      }

      results.push({ id, attempts: history.length, finalOk, finalCorrelationId, finalError, history });

      await admin.from("admin_sensitive_audit").insert({
        action: "stripe_delivery_reprocess",
        actor_id: actorId,
        route: "/admin/stripe-deliveries",
        target: `stripe_webhook_deliveries#${id}`,
        details: `auto_retry summary attempts=${history.length} finalOk=${finalOk}`,
        payload: {
          originalDeliveryId: id,
          autoRetry: true,
          autoRetrySummary: true,
          maxAttempts: data.maxAttempts,
          baseDelayMs: data.baseDelayMs,
          finalOk,
          finalCorrelationId,
          finalError,
          history,
        } as never,
      });
    }


    const summary = {
      total: results.length,
      recovered: results.filter((r) => r.finalOk).length,
      stillFailing: results.filter((r) => !r.finalOk).length,
      totalAttempts: results.reduce((n, r) => n + r.attempts, 0),
    };
    return { results, summary };
  });

/* ─────────── detailed export for reprocessed deliveries ─────────── */

const detailedIdsSchema = z.object({ ids: z.array(z.string().uuid()).min(1).max(500) });

/**
 * Retorna, para uma lista de delivery ids, os campos detalhados necessários
 * para exportar CSV com logs de request/response/headers + histórico de
 * auto-retry por tentativa. Usado pelo botão "CSV detalhado (reprocessados)"
 * em /admin/stripe-deliveries.
 */
export const getReprocessedDeliveriesDetailed = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => detailedIdsSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context as any);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as any;

    const { data: deliveries, error } = await admin
      .from("stripe_webhook_deliveries")
      .select("id, correlation_id, stripe_event_id, event_type, env, source, outcome, duplicate, error, headers, metadata, created_at")
      .in("id", data.ids);
    if (error) throw error;

    const { data: audit } = await admin
      .from("admin_sensitive_audit")
      .select("id, actor_id, details, payload, created_at")
      .eq("action", "stripe_delivery_reprocess")
      .order("created_at", { ascending: false })
      .limit(1000);

    const auditByDelivery: Record<string, any[]> = {};
    for (const a of audit ?? []) {
      const did = (a.payload as any)?.originalDeliveryId;
      if (!did || !data.ids.includes(did)) continue;
      (auditByDelivery[did] ??= []).push(a);
    }

    const rows = (deliveries ?? []).map((d: any) => ({
      ...d,
      audit: auditByDelivery[d.id] ?? [],
    }));
    return { rows };
  });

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

    return { delivery, subscriptionEvent, relatedEvents };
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

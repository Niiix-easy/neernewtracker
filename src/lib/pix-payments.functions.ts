/**
 * PIX manual — solicitação e aprovação de pagamentos.
 * Fluxo: usuário paga no PIX (chave CPF do lojista) → cria uma solicitação
 * com txid/comprovante → admin confere no extrato e aprova → ativa a
 * assinatura em `user_subscriptions` (status='active').
 *
 * Não há auto-liberação porque uma chave PIX (CPF) sozinha não recebe
 * notificação do banco quando alguém paga; para isso seria necessário um
 * PSP (Mercado Pago, Asaas, Efí) com webhook — o usuário optou pelo
 * modelo manual.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const PIX_KEY = "98158945287";
export const PIX_KEY_TYPE = "CPF";
export const PIX_MERCHANT_NAME = "NERTRACKER";
export const PIX_MERCHANT_CITY = "SAO PAULO";

const createSchema = z.object({
  planSlug: z.string().min(1).max(80),
  amountCents: z.number().int().positive().max(10_000_000),
  txid: z.string().max(120).optional(),
  payerName: z.string().max(160).optional(),
  comprovanteUrl: z.string().url().max(1000).optional(),
  note: z.string().max(1000).optional(),
});

function correlationId() {
  return `pix_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

export const createPixRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof createSchema>) => createSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: row, error } = await supabase
      .from("pix_payment_requests")
      .insert({
        user_id: userId,
        plan_slug: data.planSlug,
        amount_cents: data.amountCents,
        pix_key: PIX_KEY,
        txid: data.txid ?? null,
        payer_name: data.payerName ?? null,
        comprovante_url: data.comprovanteUrl ?? null,
        note: data.note ?? null,
        correlation_id: correlationId(),
        status: "pending",
      })
      .select("id, status, correlation_id, created_at")
      .single();
    if (error) throw new Error(error.message);

    // Log de eventos: criação + comprovante (se enviado no ato)
    const events: Array<Record<string, unknown>> = [
      {
        request_id: row.id,
        user_id: userId,
        event_type: "created",
        actor_user_id: userId,
        message: "Solicitação PIX criada",
        metadata: { plan_slug: data.planSlug, amount_cents: data.amountCents, correlation_id: row.correlation_id },
      },
    ];
    if (data.comprovanteUrl) {
      events.push({
        request_id: row.id,
        user_id: userId,
        event_type: "proof_submitted",
        actor_user_id: userId,
        message: "Comprovante enviado",
        metadata: { comprovante_url: data.comprovanteUrl, txid: data.txid ?? null },
      });
    }
    await supabase.from("pix_payment_events").insert(events as never);

    return row;
  });

export const listMyPixRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("pix_payment_requests")
      .select("*")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export const cancelMyPixRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { id: string }) => z.object({ id: z.string().uuid() }).parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase
      .from("pix_payment_requests")
      .update({ status: "canceled" })
      .eq("id", data.id)
      .eq("user_id", userId)
      .eq("status", "pending");
    if (error) throw new Error(error.message);
    await supabase.from("pix_payment_events").insert({
      request_id: data.id,
      user_id: userId,
      event_type: "canceled",
      actor_user_id: userId,
      message: "Solicitação cancelada pelo usuário",
    } as never);
    return { ok: true };
  });

export const listMyPixRequestEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { requestId: string }) =>
    z.object({ requestId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: rows, error } = await supabase
      .from("pix_payment_events")
      .select("id, event_type, message, metadata, actor_user_id, created_at, user_id")
      .eq("request_id", data.requestId)
      .order("created_at", { ascending: true })
      .limit(200);
    if (error) throw new Error(error.message);
    return (rows ?? []).filter((r) => r.user_id === userId);
  });

export const listAdminPixRequestEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: { requestId: string }) =>
    z.object({ requestId: z.string().uuid() }).parse(data),
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    const { data: rows, error } = await supabase
      .from("pix_payment_events")
      .select("*")
      .eq("request_id", data.requestId)
      .order("created_at", { ascending: true })
      .limit(500);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

const listAdminSchema = z.object({
  status: z.enum(["pending", "approved", "rejected", "canceled", "all"]).default("pending"),
  limit: z.number().int().min(1).max(500).default(100),
});

export const adminListPixRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof listAdminSchema>) => listAdminSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");
    let q = supabase
      .from("pix_payment_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status !== "all") q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

const decideSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(["approve", "reject"]),
  note: z.string().max(1000).optional(),
  /** Duração da assinatura em dias quando aprovada (default 30 = mensal). */
  durationDays: z.number().int().min(1).max(3650).default(30),
});

export const adminDecidePixRequest = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: z.infer<typeof decideSchema>) => decideSchema.parse(data))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { data: isAdmin } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
    if (!isAdmin) throw new Error("Forbidden");

    const { data: req, error: reqErr } = await supabase
      .from("pix_payment_requests")
      .select("id, user_id, plan_slug, amount_cents, status, correlation_id")
      .eq("id", data.id)
      .maybeSingle();
    if (reqErr) throw new Error(reqErr.message);
    if (!req) throw new Error("Solicitação não encontrada");
    if (req.status !== "pending") throw new Error(`Solicitação já ${req.status}`);

    if (data.decision === "reject") {
      const { error } = await supabase
        .from("pix_payment_requests")
        .update({
          status: "rejected",
          decided_by: userId,
          decided_at: new Date().toISOString(),
          decision_note: data.note ?? null,
        })
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      await supabase.from("pix_payment_events").insert({
        request_id: req.id,
        user_id: req.user_id,
        event_type: "rejected",
        actor_user_id: userId,
        message: data.note ?? "Solicitação recusada pelo administrador",
        metadata: { correlation_id: req.correlation_id },
      } as never);
      return { ok: true, status: "rejected" as const };
    }

    // Approve: ativa a assinatura.
    const now = new Date();
    const end = new Date(now.getTime() + data.durationDays * 86_400_000);

    // Usa o cliente admin apenas para gravar em user_subscriptions, evitando
    // depender de RLS específica de writes por admin. A autorização já foi
    // verificada acima via has_role.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { error: subErr } = await supabaseAdmin.from("user_subscriptions").insert({
      user_id: req.user_id,
      plan_slug: req.plan_slug,
      status: "active",
      current_period_start: now.toISOString(),
      current_period_end: end.toISOString(),
      environment: "live",
      provider: "pix_manual",
      metadata: {
        pix_request_id: req.id,
        correlation_id: req.correlation_id,
        approved_by: userId,
        amount_cents: req.amount_cents,
      },
    } as never);
    if (subErr) throw new Error(`Falha ao ativar assinatura: ${subErr.message}`);

    const { error: updErr } = await supabase
      .from("pix_payment_requests")
      .update({
        status: "approved",
        decided_by: userId,
        decided_at: new Date().toISOString(),
        decision_note: data.note ?? null,
      })
      .eq("id", data.id);
    if (updErr) throw new Error(updErr.message);

    await supabase.from("pix_payment_events").insert({
      request_id: req.id,
      user_id: req.user_id,
      event_type: "approved",
      actor_user_id: userId,
      message: data.note ?? `Assinatura ativada por ${data.durationDays} dia(s)`,
      metadata: {
        correlation_id: req.correlation_id,
        period_end: end.toISOString(),
        duration_days: data.durationDays,
      },
    } as never);

    return { ok: true, status: "approved" as const, periodEnd: end.toISOString() };
  });

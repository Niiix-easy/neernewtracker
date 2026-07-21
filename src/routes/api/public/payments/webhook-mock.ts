/**
 * Mock endpoint para testar o pipeline de webhook Stripe em staging sem
 * depender de credenciais live. Aceita o mesmo contrato do endpoint real
 * (evento Stripe JSON) e roteia para `processStripeWebhookEvent`.
 *
 * Segurança:
 *  - habilitado apenas quando `STRIPE_WEBHOOK_MOCK_ENABLED === "true"`;
 *  - exige header `x-mock-token` igual a `STRIPE_WEBHOOK_MOCK_TOKEN`;
 *  - grava eventos com `environment = "sandbox"` para nunca confundir com
 *    dados live.
 */
import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { processStripeWebhookEvent } from "@/lib/stripe-webhook-handler";
import {
  reportStripeWebhook,
  newCorrelationId,
  sanitizeStripeHeaders,
} from "@/lib/stripe-webhook-telemetry.server";

let _supabase: ReturnType<typeof createClient> | null = null;
function getSupabase() {
  if (!_supabase) {
    _supabase = createClient(
      process.env.SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
    );
  }
  return _supabase;
}

async function isDuplicate(supabase: ReturnType<typeof createClient>, eventId: string): Promise<boolean> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (supabase as any)
    .from("subscription_events")
    .select("stripe_event_id")
    .eq("stripe_event_id", eventId)
    .maybeSingle();
  return Boolean(data);
}

export const Route = createFileRoute("/api/public/payments/webhook-mock")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const correlationId = newCorrelationId("swh_mock");
        const headers = sanitizeStripeHeaders(request);
        if (process.env.STRIPE_WEBHOOK_MOCK_ENABLED !== "true") {
          return new Response(
            JSON.stringify({ error: "mock_disabled", correlationId }),
            { status: 404, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
          );
        }
        const expected = process.env.STRIPE_WEBHOOK_MOCK_TOKEN;
        const provided = request.headers.get("x-mock-token");
        if (!expected || provided !== expected) {
          return new Response(
            JSON.stringify({ error: "unauthorized", correlationId }),
            { status: 401, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
          );
        }
        let event: { id: string; type: string; data: { object: Record<string, unknown> } };
        try {
          event = await request.json();
          if (!event?.id || !event?.type || !event?.data?.object) {
            return new Response(
              JSON.stringify({ error: "invalid_event_shape", correlationId }),
              { status: 400, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
            );
          }
        } catch {
          return new Response(
            JSON.stringify({ error: "invalid_json", correlationId }),
            { status: 400, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
          );
        }

        try {
          const supabase = getSupabase();
          if (await isDuplicate(supabase, event.id)) {
            await reportStripeWebhook({
              correlationId,
              eventId: event.id,
              eventType: event.type,
              env: "sandbox",
              source: "mock",
              outcome: "duplicate",
              headers,
              metadata: { reason: "event_id_already_processed", duplicateOfEventId: event.id },
            });
            return Response.json(
              { received: true, mock: true, duplicate: true, eventId: event.id, correlationId },
              { headers: { "x-correlation-id": correlationId } },
            );
          }
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await processStripeWebhookEvent(event, "sandbox", supabase as any);
          await reportStripeWebhook({
            correlationId,
            eventId: event.id,
            eventType: event.type,
            env: "sandbox",
            source: "mock",
            outcome: "processed",
            headers,
          });
          return Response.json(
            { received: true, mock: true, eventId: event.id, correlationId },
            { headers: { "x-correlation-id": correlationId } },
          );
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          await reportStripeWebhook({
            correlationId,
            eventId: event.id,
            eventType: event.type,
            env: "sandbox",
            source: "mock",
            outcome: "failed",
            error: message,
            headers,
            metadata: { reason: "handler_error" },
          });
          return new Response(
            JSON.stringify({ error: "mock_processing_error", correlationId }),
            { status: 500, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
          );
        }
      },
    },
  },
});

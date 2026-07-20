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
import { reportStripeWebhookFailure } from "@/lib/stripe-webhook-telemetry.server";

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

export const Route = createFileRoute("/api/public/payments/webhook-mock")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        if (process.env.STRIPE_WEBHOOK_MOCK_ENABLED !== "true") {
          return new Response("mock disabled", { status: 404 });
        }
        const expected = process.env.STRIPE_WEBHOOK_MOCK_TOKEN;
        const provided = request.headers.get("x-mock-token");
        if (!expected || provided !== expected) {
          return new Response("unauthorized", { status: 401 });
        }
        let event: { id: string; type: string; data: { object: Record<string, unknown> } };
        try {
          event = await request.json();
          if (!event?.id || !event?.type || !event?.data?.object) {
            return new Response("invalid event shape", { status: 400 });
          }
        } catch {
          return new Response("invalid json", { status: 400 });
        }

        try {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await processStripeWebhookEvent(event, "sandbox", getSupabase() as any);
          return Response.json({ received: true, mock: true, eventId: event.id });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error("[payments/webhook-mock] processing error:", message);
          await reportStripeWebhookFailure({
            eventId: event.id,
            eventType: event.type,
            env: "sandbox",
            source: "mock",
            error: message,
          });
          return new Response("mock processing error", { status: 500 });
        }
      },
    },
  },
});

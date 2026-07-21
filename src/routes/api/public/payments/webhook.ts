import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { verifyWebhook, type StripeEnv } from "@/lib/stripe.server";
import { processStripeWebhookEvent } from "@/lib/stripe-webhook-handler";
import {
  reportStripeWebhook,
  newCorrelationId,
  sanitizeStripeHeaders,
} from "@/lib/stripe-webhook-telemetry.server";
import {
  sendSubscriptionEmail,
  renderPlanChangedEmail,
  renderPaymentFailedEmail,
} from "@/lib/subscription-emails.server";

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

export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const correlationId = newCorrelationId("swh_real");
        const headers = sanitizeStripeHeaders(request);
        const rawEnv = new URL(request.url).searchParams.get("env");
        if (rawEnv !== "sandbox" && rawEnv !== "live") {
          console.error(JSON.stringify({ level: "error", channel: "stripe-webhook", correlationId, msg: "invalid env", env: rawEnv }));
          return Response.json(
            { received: true, ignored: "invalid env", correlationId },
            { headers: { "x-correlation-id": correlationId } },
          );
        }
        const env: StripeEnv = rawEnv;
        let currentEvent: { id?: string; type?: string } = {};
        try {
          const event = await verifyWebhook(request, env);
          currentEvent = { id: event.id, type: event.type };
          const supabase = getSupabase();

          // Idempotência: se já processamos esse event.id, ignora com 200
          // e emite telemetria classificada como "duplicate".
          if (await isDuplicate(supabase, event.id)) {
            await reportStripeWebhook({
              correlationId,
              eventId: event.id,
              eventType: event.type,
              env,
              source: "real",
              outcome: "duplicate",
              headers,
              metadata: { reason: "event_id_already_processed", duplicateOfEventId: event.id },
            });
            return Response.json(
              { received: true, duplicate: true, correlationId },
              { headers: { "x-correlation-id": correlationId } },
            );
          }

          const notify = async (opts: {
            userId: string;
            eventType: string;
            planSlug: string | null;
            status: string | null;
            reason: string | null;
          }) => {
            try {
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              const admin = supabase as any;
              const { data: userRes } = await admin.auth.admin.getUserById(opts.userId);
              const email = userRes?.user?.email as string | undefined;
              if (!email) return;
              let planName = opts.planSlug ?? "Assinatura";
              if (opts.planSlug) {
                const { data: plan } = await admin
                  .from("subscription_plans")
                  .select("name")
                  .eq("slug", opts.planSlug)
                  .maybeSingle();
                if (plan?.name) planName = plan.name;
              }
              const msg =
                opts.eventType === "invoice.payment_failed"
                  ? renderPaymentFailedEmail(planName, opts.reason)
                  : renderPlanChangedEmail(planName, opts.status ?? "atualizado");
              await sendSubscriptionEmail({ to: email, subject: msg.subject, html: msg.html });
            } catch (e) {
              console.error(JSON.stringify({ level: "error", channel: "stripe-webhook", correlationId, msg: "notify error", error: String(e) }));
            }
          };

          // Reconciliação de preços/produtos Stripe → estado local dos planos.
          let reconciliation: { handled: boolean; drift: boolean; planSlug?: string | null; reason?: string } | undefined;
          if (event.type.startsWith("price.") || event.type.startsWith("product.")) {
            try {
              const { reconcileStripePriceEvent } = await import(
                "@/lib/plans-stripe-reconcile.server"
              );
              reconciliation = await reconcileStripePriceEvent({
                eventType: event.type,
                correlationId,
                env,
                object: (event as any).data?.object ?? {},
              });
            } catch (e) {
              console.error(
                JSON.stringify({
                  level: "error",
                  channel: "stripe-webhook",
                  correlationId,
                  msg: "plan reconciliation failed",
                  error: e instanceof Error ? e.message : String(e),
                }),
              );
            }
          }

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await processStripeWebhookEvent(event, env, supabase as any, notify);
          await reportStripeWebhook({
            correlationId,
            eventId: event.id,
            eventType: event.type,
            env,
            source: "real",
            outcome: "processed",
            headers,
            metadata: reconciliation ? { reconciliation } : undefined,
          });
          return Response.json(
            { received: true, correlationId, reconciliation },
            { headers: { "x-correlation-id": correlationId } },
          );
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          const failureReason = /signature|hmac|timestamp/i.test(message)
            ? "signature_verification_failed"
            : "handler_error";
          await reportStripeWebhook({
            correlationId,
            eventId: currentEvent.id ?? "unknown",
            eventType: currentEvent.type ?? "unknown",
            env,
            source: "real",
            outcome: "failed",
            error: message,
            headers,
            metadata: { reason: failureReason },
          });
          return new Response(
            JSON.stringify({ error: "webhook_error", correlationId }),
            { status: 400, headers: { "content-type": "application/json", "x-correlation-id": correlationId } },
          );
        }
      },
    },
  },
});

import { createFileRoute } from "@tanstack/react-router";
import { createClient } from "@supabase/supabase-js";
import { verifyWebhook, type StripeEnv } from "@/lib/stripe.server";
import { processStripeWebhookEvent } from "@/lib/stripe-webhook-handler";
import { reportStripeWebhookFailure } from "@/lib/stripe-webhook-telemetry.server";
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

export const Route = createFileRoute("/api/public/payments/webhook")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const rawEnv = new URL(request.url).searchParams.get("env");
        if (rawEnv !== "sandbox" && rawEnv !== "live") {
          console.error("[payments/webhook] invalid env:", rawEnv);
          return Response.json({ received: true, ignored: "invalid env" });
        }
        const env: StripeEnv = rawEnv;
        let currentEvent: { id?: string; type?: string } = {};
        try {
          const event = await verifyWebhook(request, env);
          currentEvent = { id: event.id, type: event.type };
          const supabase = getSupabase();

          // Notification helper: look up email + plan name and send.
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
              console.error("[payments/webhook] notify error:", e);
            }
          };

          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          await processStripeWebhookEvent(event, env, supabase as any, notify);
          return Response.json({ received: true });
        } catch (e) {
          const message = e instanceof Error ? e.message : String(e);
          console.error("[payments/webhook] error:", message);
          await reportStripeWebhookFailure({
            eventId: currentEvent.id ?? "unknown",
            eventType: currentEvent.type ?? "unknown",
            env,
            source: "real",
            error: message,
          });
          return new Response("Webhook error", { status: 400 });
        }
      },
    },
  },
});

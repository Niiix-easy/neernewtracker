/**
 * Receiver universal de webhooks de marketplace. Cada plataforma envia
 * eventos aqui com o `platform` no path; a assinatura é validada quando
 * o adapter suporta e o payload é persistido em `marketplace_webhook_events`.
 *
 * URL pública:  /api/public/webhooks/marketplace/{platform}
 *
 * Header opcional `x-connection-id` identifica a conta destino (útil quando
 * um mesmo secret atende múltiplas conexões).
 */
import { createFileRoute } from "@tanstack/react-router";
import { getAdapter, type MarketplacePlatform } from "@/lib/marketplaces";

const PLATFORMS: MarketplacePlatform[] = [
  "shopify",
  "woocommerce",
  "nuvemshop",
  "hotmart",
  "kiwify",
  "eduzz",
  "mercadolivre",
  "shopee",
];

export const Route = createFileRoute("/api/public/webhooks/marketplace/$platform")({
  server: {
    handlers: {
      POST: async ({ params, request }) => {
        const platform = params.platform as MarketplacePlatform;
        if (!PLATFORMS.includes(platform)) {
          return new Response(JSON.stringify({ error: "platform inválida" }), {
            status: 404,
            headers: { "Content-Type": "application/json" },
          });
        }

        const rawBody = await request.text();
        const headers: Record<string, string> = {};
        request.headers.forEach((v, k) => (headers[k.toLowerCase()] = v));
        const connectionId = headers["x-connection-id"] ?? null;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        let userId: string | null = null;
        let credentials: Record<string, string> = {};
        if (connectionId) {
          const { data } = await supabaseAdmin
            .from("marketplace_connections")
            .select("user_id, credentials")
            .eq("id", connectionId)
            .maybeSingle();
          if (data) {
            userId = data.user_id;
            credentials = (data.credentials ?? {}) as Record<string, string>;
          }
        }

        const adapter = getAdapter(platform);
        let signatureValid: boolean | null = null;
        if (adapter.verifyWebhook) {
          signatureValid = adapter.verifyWebhook(headers, rawBody, credentials);
        }

        let parsedPayload: unknown;
        try {
          parsedPayload = JSON.parse(rawBody);
        } catch {
          parsedPayload = { raw: rawBody };
        }

        const status = signatureValid === false ? "signature_invalid" : "received";

        await supabaseAdmin.from("marketplace_webhook_events").insert({
          user_id: userId,
          connection_id: connectionId,
          platform,
          topic: headers["x-topic"] ?? headers["x-wc-webhook-topic"] ?? headers["x-shopify-topic"] ?? null,
          external_id: (parsedPayload as any)?.id ? String((parsedPayload as any).id) : null,
          status,
          signature_valid: signatureValid,
          payload: parsedPayload as never,
          headers: headers as never,
        });

        if (signatureValid === false) {
          return new Response(JSON.stringify({ error: "invalid_signature" }), {
            status: 401,
            headers: { "Content-Type": "application/json" },
          });
        }

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      },
    },
  },
});

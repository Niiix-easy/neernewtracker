/**
 * Ingest público do Event Engine (módulos 1–4).
 * Aceita 1 evento ou lote (`{ events: [...] }`). CORS aberto (o pixel roda em
 * qualquer origem). Escrita apenas via service_role no servidor.
 */
import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";
import { rawEventSchema } from "@/lib/event-engine";

const payloadSchema = z.union([
  rawEventSchema,
  z.object({ events: z.array(rawEventSchema).min(1).max(50) }),
]);

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

export const Route = createFileRoute("/api/public/events")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        let raw: unknown;
        try {
          raw = JSON.parse((await request.text()) || "{}");
        } catch {
          return new Response("invalid json", { status: 400, headers: CORS });
        }
        const parsed = payloadSchema.safeParse(raw);
        if (!parsed.success) {
          return new Response("invalid payload", { status: 400, headers: CORS });
        }
        const events = "events" in parsed.data ? parsed.data.events : [parsed.data];

        const ua = request.headers.get("user-agent");
        const ip =
          request.headers.get("cf-connecting-ip") ||
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          null;
        const headers: Record<string, string | null> = {};
        for (const k of ["via", "forwarded", "x-proxy-id", "proxy-connection", "x-vpn"]) {
          headers[k] = request.headers.get(k);
        }

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          const { ingestNormalizedEvent } = await import("@/lib/traffic-intel.server");
          const results = [];
          for (const ev of events) {
            results.push(
              await ingestNormalizedEvent(supabaseAdmin, ev, {
                ua,
                ip,
                headers,
                asnOrg: request.headers.get("cf-ipcountry") ? null : null,
                country: request.headers.get("cf-ipcountry"),
              }),
            );
          }
          return Response.json(
            { accepted: results.length, results },
            { status: 202, headers: CORS },
          );
        } catch (e) {
          console.error("[events] handler error", e);
          return new Response("error", { status: 500, headers: CORS });
        }
      },
    },
  },
});

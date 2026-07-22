/**
 * Endpoint público que recebe os eventos do pixel.js instalado no site do cliente.
 * Grava em `public.pixel_events` via service_role. CORS aberto (o pixel roda em
 * qualquer origem). Aceita JSON e sendBeacon (text/plain).
 */
import { createFileRoute } from "@tanstack/react-router";
import { createHash } from "crypto";
import { z } from "zod";

const bodySchema = z.object({
  key: z.string().min(4).max(128),
  vid: z.string().max(128).nullable().optional(),
  event: z.string().min(1).max(64),
  url: z.string().max(2048).nullable().optional(),
  ref: z.string().max(2048).nullable().optional(),
  ts: z.number().optional(),
  utm: z.record(z.string(), z.any()).optional(),
  props: z.record(z.string(), z.any()).optional(),
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
  "access-control-max-age": "86400",
};

export const Route = createFileRoute("/api/public/pixel")({
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }) => {
        let raw: unknown;
        try {
          const text = await request.text();
          raw = JSON.parse(text || "{}");
        } catch {
          return new Response("invalid json", { status: 400, headers: CORS });
        }
        const parsed = bodySchema.safeParse(raw);
        if (!parsed.success) {
          return new Response("invalid payload", { status: 400, headers: CORS });
        }
        const b = parsed.data;
        const ua = request.headers.get("user-agent") ?? null;
        const ip =
          request.headers.get("cf-connecting-ip") ||
          request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
          "";
        const ipHash = ip ? createHash("sha256").update(ip).digest("hex").slice(0, 32) : null;

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          const { error } = await (supabaseAdmin as any).from("pixel_events").insert({
            pixel_key: b.key,
            vid: b.vid ?? null,
            event: b.event,
            url: b.url ?? null,
            referrer: b.ref ?? null,
            utm: b.utm ?? {},
            props: b.props ?? {},
            ua,
            ip_hash: ipHash,
          });
          if (error) {
            console.error("[pixel] insert error", error);
            return new Response("insert failed", { status: 500, headers: CORS });
          }
          return new Response("ok", { status: 202, headers: CORS });
        } catch (e) {
          console.error("[pixel] handler error", e);
          return new Response("error", { status: 500, headers: CORS });
        }
      },
    },
  },
});

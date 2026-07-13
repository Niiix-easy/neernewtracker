/**
 * Endpoint público de webhooks — casca HTTP.
 * A lógica está em `@/lib/webhook-handler`.
 */
import { createFileRoute } from "@tanstack/react-router";
import { processWebhook } from "@/lib/webhook-handler";
import {
  getFailed,
  listFailed,
  listLogs,
  removeFailed,
} from "@/lib/webhook-store";

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "0.0.0.0"
  );
}

function isAdmin(request: Request): boolean {
  const token = request.headers.get("x-admin-token");
  return !!token && token === (process.env.WEBHOOKS_ADMIN_TOKEN ?? "dev-admin-token");
}

export const Route = createFileRoute("/api/public/webhooks/$provider")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        if (!isAdmin(request)) return json(401, { error: "unauthorized" });
        const provider = params.provider.toLowerCase();
        const providerLogs = listLogs().filter((l) => l.provider === provider);
        const providerFailed = listFailed().filter((f) => f.provider === provider);
        return json(200, {
          provider,
          count: providerLogs.length,
          logs: providerLogs,
          failed: providerFailed.map((f) => ({
            id: f.id,
            reason: f.reason,
            idempotencyKey: f.idempotencyKey,
            createdAt: f.createdAt,
            preview: f.body.slice(0, 120),
          })),
        });
      },

      POST: async ({ request, params }) => {
        const url = new URL(request.url);
        const provider = params.provider.toLowerCase();

        if (url.searchParams.get("action") === "reprocess") {
          if (!isAdmin(request)) return json(401, { error: "unauthorized" });
          const id = url.searchParams.get("id");
          if (!id) return json(400, { error: "missing_id" });
          const failed = getFailed(id);
          if (!failed) return json(404, { error: "not_found" });
          if (failed.provider !== provider) return json(400, { error: "provider_mismatch" });

          const res = await processWebhook({
            provider,
            rawBody: failed.body,
            signature: failed.signature,
            timestampHeader: failed.timestamp,
            idempotencyKeyHeader: failed.idempotencyKey,
            ip: failed.ip,
            admin: true,
          });
          if (res.status === 200) removeFailed(id);
          return res;
        }

        const rawBody = await request.text();
        return processWebhook({
          provider,
          rawBody,
          signature: request.headers.get("x-signature") ?? "",
          timestampHeader: request.headers.get("x-timestamp") ?? "",
          idempotencyKeyHeader: request.headers.get("x-idempotency-key"),
          ip: clientIp(request),
        });
      },
    },
  },
});

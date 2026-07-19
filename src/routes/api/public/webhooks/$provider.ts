/**
 * Endpoint público de webhooks — casca HTTP.
 * Ingestão pública (POST sem action) e inspeção/reprocessamento admin
 * (GET, POST?action=reprocess) protegidos pelo guard admin server-side.
 */
import { createFileRoute } from "@tanstack/react-router";
import { processWebhook } from "@/lib/webhook-handler";
import { denyIfNotAdmin, requireAdmin, jsonResponse } from "@/lib/admin-auth.server";
import {
  appendReprocessAttempt,
  getFailed,
  listFailed,
  listLogs,
  listReprocessAttempts,
  removeFailed,
  type ReprocessStatus,
} from "@/lib/webhook-store";

function clientIp(request: Request): string {
  return (
    request.headers.get("cf-connecting-ip") ??
    request.headers.get("x-real-ip") ??
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    "0.0.0.0"
  );
}

export const Route = createFileRoute("/api/public/webhooks/$provider")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const deny = denyIfNotAdmin(request);
        if (deny) return deny;
        const provider = params.provider.toLowerCase();

        const url = new URL(request.url);
        if (url.searchParams.get("view") === "reprocess") {
          const list = listReprocessAttempts().filter((a) => a.provider === provider);
          return jsonResponse(200, { provider, count: list.length, attempts: list });
        }

        const providerLogs = listLogs().filter((l) => l.provider === provider);
        const providerFailed = listFailed().filter((f) => f.provider === provider);
        return jsonResponse(200, {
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
          const guard = requireAdmin(request);
          if (!guard.ok) return jsonResponse(guard.status, { error: guard.error });
          const id = url.searchParams.get("id");
          if (!id) return jsonResponse(400, { error: "missing_id" });
          const failed = getFailed(id);
          if (!failed) return jsonResponse(404, { error: "not_found" });
          if (failed.provider !== provider) {
            return jsonResponse(400, { error: "provider_mismatch" });
          }

          const started = Date.now();
          const res = await processWebhook({
            provider,
            rawBody: failed.body,
            signature: failed.signature,
            timestampHeader: failed.timestamp,
            idempotencyKeyHeader: failed.idempotencyKey,
            ip: failed.ip,
            admin: true,
          });

          let status: ReprocessStatus = "failed";
          let errorMsg: string | undefined;
          if (res.status === 200) {
            const clone = res.clone();
            try {
              const data = await clone.json();
              status = data?.duplicated ? "duplicated" : "success";
            } catch {
              status = "success";
            }
          } else {
            try {
              const clone = res.clone();
              const data = await clone.json();
              errorMsg = data?.error ?? `http_${res.status}`;
            } catch {
              errorMsg = `http_${res.status}`;
            }
          }

          appendReprocessAttempt({
            provider,
            failedId: id,
            idempotencyKey: failed.idempotencyKey,
            status,
            httpStatus: res.status,
            error: errorMsg,
            durationMs: Date.now() - started,
            actorSubject: guard.subject,
            actorVia: guard.via,
          });

          if (status === "success") removeFailed(id);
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

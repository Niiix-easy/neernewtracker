/**
 * `/api/admin/notification-trail/$correlationId` — exportação JSON protegida
 * da trilha completa de um correlation_id (tentativas, backoff, erros
 * completos, actor, IP e user agent).
 *
 * Autenticação: Bearer do usuário logado (sessão Cloud). Somente
 * administradores (`has_role(uid,'admin')`) recebem 200.
 *
 * Proteções: rate limit ad-hoc por usuário (janela deslizante contabilizada
 * em `trail_export_downloads`), teto de linhas e teto de bytes do payload.
 * Todo download — permitido ou bloqueado — é auditado com actor e timestamp.
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  TRAIL_EXPORT_LIMITS,
  capRows,
  decideTrailExportRate,
  enforceByteLimit,
} from "@/lib/trail-export-limits";

export const Route = createFileRoute("/api/admin/notification-trail/$correlationId")({
  server: {
    handlers: {
      GET: async ({ request, params }) => {
        const auth = request.headers.get("authorization") ?? "";
        const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
        if (!token) return Response.json({ error: "unauthorized" }, { status: 401 });

        const correlationId = String(params.correlationId ?? "").trim();
        if (!correlationId || correlationId.length > 200) {
          return Response.json({ error: "invalid correlation id" }, { status: 400 });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        const { data: userData, error: userErr } = await supabaseAdmin.auth.getUser(token);
        const user = userData?.user;
        if (userErr || !user) return Response.json({ error: "unauthorized" }, { status: 401 });

        const { data: isAdmin } = await supabaseAdmin.rpc("has_role", {
          _user_id: user.id,
          _role: "admin",
        });
        if (!isAdmin) return Response.json({ error: "forbidden" }, { status: 403 });

        const clientIp =
          request.headers.get("cf-connecting-ip") ?? request.headers.get("x-forwarded-for") ?? null;
        const userAgent = request.headers.get("user-agent") ?? null;

        const audit = (fields: Record<string, unknown>) =>
          supabaseAdmin.from("trail_export_downloads").insert({
            actor_user_id: user.id,
            actor_email: user.email ?? null,
            correlation_id: correlationId,
            client_ip: clientIp,
            user_agent: userAgent,
            ...fields,
          });

        // --- Rate limit (ad-hoc, janela deslizante por usuário) ---
        const since = new Date(Date.now() - TRAIL_EXPORT_LIMITS.windowSeconds * 1000).toISOString();
        const { data: recent } = await supabaseAdmin
          .from("trail_export_downloads")
          .select("created_at")
          .eq("actor_user_id", user.id)
          .eq("status", "allowed")
          .gte("created_at", since)
          .limit(100);

        const decision = decideTrailExportRate((recent ?? []).map((r) => r.created_at as string));
        if (!decision.allowed) {
          await audit({ status: "rate_limited" });
          return Response.json(
            {
              error: "rate_limited",
              retryAfterSeconds: decision.retryAfterSeconds,
              limit: TRAIL_EXPORT_LIMITS.maxDownloads,
              windowSeconds: TRAIL_EXPORT_LIMITS.windowSeconds,
            },
            { status: 429, headers: { "retry-after": String(decision.retryAfterSeconds) } },
          );
        }

        const url = new URL(request.url);
        const includeArchive = url.searchParams.get("includeArchive") === "1";

        const [{ data: items }, { data: attempts }, { data: archived }, { data: claims }] =
          await Promise.all([
            supabaseAdmin
              .from("app_notification_queue")
              .select("*")
              .eq("correlation_id", correlationId)
              .order("created_at", { ascending: true })
              .limit(TRAIL_EXPORT_LIMITS.maxQueueItems),
            supabaseAdmin
              .from("notification_attempt_log")
              .select("*")
              .eq("correlation_id", correlationId)
              .order("created_at", { ascending: true })
              .limit(TRAIL_EXPORT_LIMITS.maxAttempts + 1),
            includeArchive
              ? supabaseAdmin
                  .from("notification_attempt_log_archive")
                  .select("*")
                  .eq("correlation_id", correlationId)
                  .order("created_at", { ascending: true })
                  .limit(TRAIL_EXPORT_LIMITS.maxAttempts + 1)
              : Promise.resolve({ data: [] as unknown[] }),
            supabaseAdmin
              .from("notification_retry_claims")
              .select("*")
              .eq("correlation_id", correlationId)
              .limit(100),
          ]);

        const cappedAttempts = capRows(attempts ?? [], TRAIL_EXPORT_LIMITS.maxAttempts);
        const cappedArchive = capRows(
          (archived ?? []) as unknown[],
          TRAIL_EXPORT_LIMITS.maxAttempts,
        );
        const cappedItems = capRows(items ?? [], TRAIL_EXPORT_LIMITS.maxQueueItems);

        const payload = {
          correlationId,
          exportedAt: new Date().toISOString(),
          actor: {
            userId: user.id,
            email: user.email ?? null,
            ip: clientIp,
            userAgent,
          },
          includeArchive,
          limits: TRAIL_EXPORT_LIMITS,
          truncated:
            cappedAttempts.truncated || cappedArchive.truncated || cappedItems.truncated,
          queueItems: cappedItems.rows,
          attempts: cappedAttempts.rows as unknown[],
          archivedAttempts: cappedArchive.rows,
          idempotencyClaims: claims ?? [],
        };

        const { body, bytes, truncated } = enforceByteLimit(payload);
        const rowsReturned =
          payload.attempts.length + payload.archivedAttempts.length + payload.queueItems.length;

        await audit({
          status: "allowed",
          include_archive: includeArchive,
          rows_returned: rowsReturned,
          bytes,
          truncated,
        });

        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="trilha-${correlationId}.json"`,
            "cache-control": "no-store",
            "x-export-truncated": truncated ? "1" : "0",
            "x-export-rows": String(rowsReturned),
            "x-ratelimit-remaining": String(decision.remaining - 1),
          },
        });
      },
    },
  },
});

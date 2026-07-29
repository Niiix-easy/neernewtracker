/**
 * `/api/admin/notification-trail/$correlationId` — exportação JSON protegida
 * da trilha completa de um correlation_id (tentativas, backoff, erros
 * completos, actor, IP e user agent).
 *
 * Autenticação: Bearer do usuário logado (sessão Cloud). Somente
 * administradores (`has_role(uid,'admin')`) recebem 200.
 */
import { createFileRoute } from "@tanstack/react-router";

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

        const url = new URL(request.url);
        const includeArchive = url.searchParams.get("includeArchive") === "1";

        const [{ data: items }, { data: attempts }, { data: archived }, { data: claims }] =
          await Promise.all([
            supabaseAdmin
              .from("app_notification_queue")
              .select("*")
              .eq("correlation_id", correlationId)
              .order("created_at", { ascending: true })
              .limit(500),
            supabaseAdmin
              .from("notification_attempt_log")
              .select("*")
              .eq("correlation_id", correlationId)
              .order("created_at", { ascending: true })
              .limit(2000),
            includeArchive
              ? supabaseAdmin
                  .from("notification_attempt_log_archive")
                  .select("*")
                  .eq("correlation_id", correlationId)
                  .order("created_at", { ascending: true })
                  .limit(2000)
              : Promise.resolve({ data: [] as unknown[] }),
            supabaseAdmin
              .from("notification_retry_claims")
              .select("*")
              .eq("correlation_id", correlationId)
              .limit(100),
          ]);

        const payload = {
          correlationId,
          exportedAt: new Date().toISOString(),
          actor: {
            userId: user.id,
            email: user.email ?? null,
            ip:
              request.headers.get("cf-connecting-ip") ??
              request.headers.get("x-forwarded-for") ??
              null,
            userAgent: request.headers.get("user-agent") ?? null,
          },
          includeArchive,
          queueItems: items ?? [],
          attempts: attempts ?? [],
          archivedAttempts: archived ?? [],
          idempotencyClaims: claims ?? [],
        };

        return new Response(JSON.stringify(payload, null, 2), {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="trilha-${correlationId}.json"`,
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});

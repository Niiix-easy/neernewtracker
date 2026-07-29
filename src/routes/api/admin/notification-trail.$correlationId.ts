/**
 * `/api/admin/notification-trail/$correlationId` — exportação protegida da
 * trilha completa de um correlation_id em **JSON** ou **CSV** (Excel).
 *
 * Autenticação: Bearer do usuário logado (sessão Cloud). Somente
 * administradores (`has_role(uid,'admin')`) recebem 200.
 *
 * Proteções: rate limit ad-hoc por usuário e por correlation_id (janela
 * deslizante contabilizada em `trail_export_downloads`), paginação
 * server-side (`offset`/`limit`) para reduzir payload sem truncar, teto de
 * linhas e teto de bytes. Todo download — permitido ou bloqueado — é
 * auditado com actor, IP, user agent, formato, intervalo e os filtros
 * avançados usados.
 */
import { createFileRoute } from "@tanstack/react-router";
import {
  TRAIL_EXPORT_LIMITS,
  capRows,
  decideTrailExportRate,
  enforceByteLimit,
} from "@/lib/trail-export-limits";
import {
  TRAIL_CSV_COLUMNS,
  attemptsToCsv,
  parseExportFilters,
  parseExportRange,
} from "@/lib/trail-export-csv";
import { classifyErrorType } from "@/lib/notification-trail-filters";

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
        const range = parseExportRange(url.searchParams, TRAIL_EXPORT_LIMITS.maxAttempts, 1000);
        const filters = parseExportFilters(url.searchParams, range);
        const includeArchive = filters.includeArchive;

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
            format: filters.format,
            filters: filters as unknown as never,
            offset_rows: range.offset,
            limit_rows: range.limit,
            include_archive: includeArchive,
            ...fields,
          });

        // --- Rate limit (ad-hoc: por usuário e por correlation_id) ---
        const since = new Date(Date.now() - TRAIL_EXPORT_LIMITS.windowSeconds * 1000).toISOString();
        const { data: recent } = await supabaseAdmin
          .from("trail_export_downloads")
          .select("created_at, correlation_id")
          .eq("actor_user_id", user.id)
          .eq("status", "allowed")
          .gte("created_at", since)
          .limit(200);

        const recentRows = (recent ?? []) as { created_at: string; correlation_id?: string }[];
        const byUser = decideTrailExportRate(recentRows.map((r) => r.created_at));
        const byCorrelation = decideTrailExportRate(
          recentRows.filter((r) => r.correlation_id === correlationId).map((r) => r.created_at),
        );
        const decision = !byUser.allowed ? byUser : byCorrelation;
        if (!decision.allowed) {
          const scope = !byUser.allowed ? "user" : "correlation_id";
          await audit({ status: "rate_limited" });
          return Response.json(
            {
              error: "rate_limited",
              scope,
              reason:
                scope === "user"
                  ? "Limite de exportações por usuário atingido."
                  : "Limite de exportações para este correlation_id atingido.",
              retryAfterSeconds: decision.retryAfterSeconds,
              limit: TRAIL_EXPORT_LIMITS.maxDownloads,
              windowSeconds: TRAIL_EXPORT_LIMITS.windowSeconds,
            },
            {
              status: 429,
              headers: {
                "retry-after": String(decision.retryAfterSeconds),
                "x-export-rate-scope": scope,
              },
            },
          );
        }

        const attemptsTable = includeArchive
          ? "notification_attempt_log_archive"
          : "notification_attempt_log";

        let attemptsFiltered = supabaseAdmin
          .from(attemptsTable)
          .select("*")
          .eq("correlation_id", correlationId);
        if (filters.from) attemptsFiltered = attemptsFiltered.gte("created_at", filters.from);
        if (filters.to) attemptsFiltered = attemptsFiltered.lte("created_at", filters.to);
        if (filters.sources.length) attemptsFiltered = attemptsFiltered.in("source", filters.sources);
        const attemptsQuery = attemptsFiltered
          .order("created_at", { ascending: true })
          .range(range.offset, range.offset + range.limit - 1);


        const [{ data: items }, { data: attemptRows }, { data: claims }, { count: totalAttempts }] =
          await Promise.all([
            supabaseAdmin
              .from("app_notification_queue")
              .select("*")
              .eq("correlation_id", correlationId)
              .order("created_at", { ascending: true })
              .limit(TRAIL_EXPORT_LIMITS.maxQueueItems),
            attemptsQuery,
            supabaseAdmin
              .from("notification_retry_claims")
              .select("*")
              .eq("correlation_id", correlationId)
              .limit(100),
            supabaseAdmin
              .from(attemptsTable)
              .select("id", { count: "exact", head: true })
              .eq("correlation_id", correlationId),
          ]);

        // Filtros derivados (tipo de erro e busca livre) aplicados na página.
        const types = filters.errorTypes.length ? new Set(filters.errorTypes) : null;
        const term = filters.search?.toLowerCase() ?? null;
        const filtered = ((attemptRows ?? []) as Record<string, unknown>[]).filter((r) => {
          if (types && !types.has(classifyErrorType(r.error as string | null))) return false;
          if (term) {
            const hay = `${r.kind ?? ""} ${r.outcome ?? ""} ${r.status_after ?? ""} ${r.source ?? ""} ${r.error ?? ""}`.toLowerCase();
            if (!hay.includes(term)) return false;
          }
          return true;
        });

        const cappedAttempts = capRows(filtered, TRAIL_EXPORT_LIMITS.maxAttempts);
        const cappedItems = capRows(items ?? [], TRAIL_EXPORT_LIMITS.maxQueueItems);

        const total = Number(totalAttempts ?? cappedAttempts.rows.length);
        const nextOffset =
          range.offset + range.limit < total ? range.offset + range.limit : null;
        const pagination = {
          offset: range.offset,
          limit: range.limit,
          returned: cappedAttempts.rows.length,
          total,
          nextOffset,
          hasMore: nextOffset !== null,
        };

        const filename = `trilha-${correlationId}-${range.offset + 1}-${range.offset + range.limit}`;

        if (filters.format === "csv") {
          const csv = attemptsToCsv(
            cappedAttempts.rows.map((r) => ({
              ...r,
              correlation_id: correlationId,
            })),
            TRAIL_CSV_COLUMNS,
          );
          const bytes = new TextEncoder().encode(csv).length;
          await audit({
            status: "allowed",
            rows_returned: cappedAttempts.rows.length,
            bytes,
            truncated: cappedAttempts.truncated,
          });
          return new Response(csv, {
            status: 200,
            headers: {
              "content-type": "text/csv; charset=utf-8",
              "content-disposition": `attachment; filename="${filename}.csv"`,
              "cache-control": "no-store",
              "x-export-truncated": cappedAttempts.truncated ? "1" : "0",
              "x-export-rows": String(cappedAttempts.rows.length),
              "x-export-total": String(total),
              "x-export-next-offset": nextOffset === null ? "" : String(nextOffset),
              "x-ratelimit-remaining": String(decision.remaining - 1),
            },
          });
        }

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
          filters,
          pagination,
          truncated: cappedAttempts.truncated || cappedItems.truncated,
          queueItems: cappedItems.rows,
          attempts: cappedAttempts.rows as unknown[],
          archivedAttempts: [] as unknown[],
          idempotencyClaims: claims ?? [],
        };

        const { body, bytes, truncated } = enforceByteLimit(payload);
        const rowsReturned = payload.attempts.length + payload.queueItems.length;

        await audit({
          status: "allowed",
          rows_returned: rowsReturned,
          bytes,
          truncated,
        });

        return new Response(body, {
          status: 200,
          headers: {
            "content-type": "application/json; charset=utf-8",
            "content-disposition": `attachment; filename="${filename}.json"`,
            "cache-control": "no-store",
            "x-export-truncated": truncated ? "1" : "0",
            "x-export-rows": String(rowsReturned),
            "x-export-total": String(total),
            "x-export-next-offset": nextOffset === null ? "" : String(nextOffset),
            "x-ratelimit-remaining": String(decision.remaining - 1),
          },
        });
      },
    },
  },
});

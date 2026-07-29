/**
 * Download por URL assinada (streaming) da trilha de notificações.
 *
 * - Aceita 1..N correlation_ids em um único arquivo consolidado (CSV/JSON).
 * - Serve por `ReadableStream`, paginando o banco em blocos: nem o servidor
 *   nem a resposta materializam o payload inteiro (evita timeout/OOM).
 * - O token é HMAC-assinado, expira em minutos e carrega o actor para
 *   auditoria em `trail_export_downloads`.
 * - Rate limit por actor (janela deslizante) reaproveitando a mesma política
 *   do export por correlation_id.
 */
import { createFileRoute } from "@tanstack/react-router";
import { verifyExportToken } from "@/lib/export-signing";
import { attemptsToCsv, csvCell, TRAIL_CSV_COLUMNS } from "@/lib/trail-export-csv";
import { classifyErrorType } from "@/lib/notification-trail-filters";
import { decideTrailExportRate, TRAIL_EXPORT_LIMITS } from "@/lib/trail-export-limits";

const PAGE = 500;
const MAX_BYTES = TRAIL_EXPORT_LIMITS.maxBytes * 4; // streaming permite payload maior

type Row = Record<string, unknown>;

export const Route = createFileRoute("/api/public/exports/trail/$token")({
  server: {
    handlers: {
      GET: async ({ params, request }) => {
        const secret = process.env.EXPORT_SIGNING_SECRET;
        if (!secret) return new Response("export signing not configured", { status: 500 });

        const verified = await verifyExportToken(params.token, secret);
        if (!verified.ok) {
          const status = verified.reason === "expired" ? 410 : 401;
          return new Response(`invalid token: ${verified.reason}`, { status });
        }
        const p = verified.payload;

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

        // --- rate limit por actor -----------------------------------------
        const sinceIso = new Date(
          Date.now() - TRAIL_EXPORT_LIMITS.windowSeconds * 1000,
        ).toISOString();
        const { data: recent } = await supabaseAdmin
          .from("trail_export_downloads")
          .select("created_at")
          .eq("actor_user_id", p.uid)
          .eq("status", "allowed")
          .gte("created_at", sinceIso);
        const decision = decideTrailExportRate((recent ?? []).map((r) => r.created_at));

        const auditBase = {
          actor_user_id: p.uid,
          actor_email: p.email,
          correlation_id: p.cids.length === 1 ? p.cids[0] : `batch:${p.cids.length}`,
          format: p.format,
          include_archive: p.includeArchive,
          offset_rows: p.offset,
          limit_rows: p.limit,
          client_ip:
            request.headers.get("cf-connecting-ip") ??
            request.headers.get("x-forwarded-for") ??
            null,
          user_agent: request.headers.get("user-agent"),
          filters: {
            signed: true,
            jti: p.jti,
            correlationIds: p.cids,
            from: p.from,
            to: p.to,
            sources: p.sources,
            errorTypes: p.errorTypes,
            search: p.search,
          } as never,
        };

        if (!decision.allowed) {
          await supabaseAdmin
            .from("trail_export_downloads")
            .insert({ ...auditBase, status: "rate_limited", rows_returned: 0, bytes: 0 });
          return new Response("rate limited", {
            status: 429,
            headers: { "Retry-After": String(decision.retryAfterSeconds) },
          });
        }

        const { data: auditRow } = await supabaseAdmin
          .from("trail_export_downloads")
          .insert({ ...auditBase, status: "allowed", rows_returned: 0, bytes: 0 })
          .select("id")
          .single();

        const wantTypes = p.errorTypes.length ? new Set(p.errorTypes) : null;
        const term = p.search?.toLowerCase() ?? null;

        const fetchPage = async (table: "notification_attempt_log" | "notification_attempt_log_archive", from: number) => {
          let q = supabaseAdmin
            .from(table)
            .select(
              "correlation_id, created_at, attempt_no, outcome, status_after, kind, source, backoff_ms, next_attempt_at, queue_item_id, error",
            )
            .in("correlation_id", p.cids)
            .order("created_at", { ascending: true })
            .range(from, from + PAGE - 1);
          if (p.from) q = q.gte("created_at", p.from);
          if (p.to) q = q.lte("created_at", p.to);
          if (p.sources.length) q = q.in("source", p.sources);
          const { data } = await q;
          return (data ?? []) as Row[];
        };

        const keep = (r: Row) => {
          if (wantTypes && !wantTypes.has(classifyErrorType(r.error as string | null))) return false;
          if (term) {
            const hay = `${r.kind ?? ""} ${r.outcome ?? ""} ${r.status_after ?? ""} ${r.source ?? ""} ${r.error ?? ""}`.toLowerCase();
            if (!hay.includes(term)) return false;
          }
          return true;
        };

        const encoder = new TextEncoder();
        let emitted = 0;
        let bytes = 0;
        let truncated = false;

        const tables: ("notification_attempt_log" | "notification_attempt_log_archive")[] =
          p.includeArchive
            ? ["notification_attempt_log", "notification_attempt_log_archive"]
            : ["notification_attempt_log"];

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const push = (text: string) => {
              const chunk = encoder.encode(text);
              bytes += chunk.byteLength;
              controller.enqueue(chunk);
            };

            if (p.format === "csv") {
              push(attemptsToCsv([]).replace(/\r\n$/, "\r\n"));
            } else {
              push(
                `{"generatedAt":${JSON.stringify(new Date().toISOString())},"correlationIds":${JSON.stringify(p.cids)},"jti":${JSON.stringify(p.jti)},"offset":${p.offset},"limit":${p.limit},"attempts":[`,
              );
            }

            let skipped = 0;
            let first = true;
            try {
              outer: for (const table of tables) {
                let from = 0;
                for (;;) {
                  const page = await fetchPage(table, from);
                  if (page.length === 0) break;
                  for (const row of page) {
                    if (!keep(row)) continue;
                    if (skipped < p.offset) {
                      skipped += 1;
                      continue;
                    }
                    if (emitted >= p.limit) {
                      truncated = true;
                      break outer;
                    }
                    if (bytes >= MAX_BYTES) {
                      truncated = true;
                      break outer;
                    }
                    if (p.format === "csv") {
                      push(TRAIL_CSV_COLUMNS.map((c) => csvCell(row[c])).join(";") + "\r\n");
                    } else {
                      push((first ? "" : ",") + JSON.stringify(row));
                    }
                    first = false;
                    emitted += 1;
                  }
                  if (page.length < PAGE) break;
                  from += PAGE;
                }
              }
              if (p.format === "json") {
                push(`],"rows":${emitted},"truncated":${truncated}}`);
              }
            } catch (e) {
              if (p.format === "json") {
                push(`],"rows":${emitted},"truncated":true,"error":${JSON.stringify(String(e))}}`);
              }
              truncated = true;
            } finally {
              controller.close();
              if (auditRow?.id) {
                await supabaseAdmin
                  .from("trail_export_downloads")
                  .update({ rows_returned: emitted, bytes, truncated })
                  .eq("id", auditRow.id);
              }
            }
          },
        });

        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const name =
          p.cids.length === 1
            ? `trilha-${p.cids[0].slice(0, 40)}-${stamp}`
            : `trilha-lote-${p.cids.length}-${stamp}`;

        return new Response(stream, {
          headers: {
            "Content-Type": p.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${name}.${p.format}"`,
            "Cache-Control": "no-store",
            "x-export-jti": p.jti,
            "x-export-correlations": String(p.cids.length),
          },
        });
      },
    },
  },
});

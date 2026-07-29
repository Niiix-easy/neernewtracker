/**
 * Download por URL assinada (streaming) da trilha de notificações.
 *
 * - Aceita 1..N correlation_ids em um único arquivo consolidado (CSV/JSON).
 * - Serve por `ReadableStream`, paginando o banco por keyset (created_at,id):
 *   nem o servidor nem a resposta materializam o payload inteiro.
 * - Retomável: o progresso é salvo em `export_checkpoints` (cursor + linhas +
 *   bytes). Com `resume`, o download continua do último cursor gravado, sem
 *   reprocessar o que já foi baixado.
 * - Token HMAC-assinado, com expiração e actor para auditoria em
 *   `trail_export_downloads`; rate limit por actor.
 */
import { createFileRoute } from "@tanstack/react-router";
import { verifyExportToken } from "@/lib/export-signing";
import { attemptsToCsv, csvCell, TRAIL_CSV_COLUMNS } from "@/lib/trail-export-csv";
import { classifyErrorType } from "@/lib/notification-trail-filters";
import { decideTrailExportRate, TRAIL_EXPORT_LIMITS } from "@/lib/trail-export-limits";
import { Sha256Stream, computeExportEtag, type ExportPart } from "@/lib/sha256-stream";
import { notifyExportDownloadOutcome } from "@/lib/export-download-notify.server";

const PAGE = 500;
/** Grava o checkpoint a cada N linhas emitidas. */
const CHECKPOINT_EVERY = 1_000;
const MAX_BYTES = TRAIL_EXPORT_LIMITS.maxBytes * 4; // streaming permite payload maior

type Row = Record<string, unknown>;
type TrailTable = "notification_attempt_log" | "notification_attempt_log_archive";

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
            exportKey: p.key,
            resume: p.resume,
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

        // --- checkpoint (retomada) ----------------------------------------
        const { data: existing } = await supabaseAdmin
          .from("export_checkpoints")
          .select(
            "id, cursor_created_at, cursor_id, cursor_table, rows_emitted, bytes_emitted, status, cancel_requested, cancel_reason, parts, rows_by_correlation, etag",
          )
          .eq("user_id", p.uid)
          .eq("export_key", p.key)
          .maybeSingle();

        // Cancelamento pedido no Admin: nem inicia um novo download.
        if (existing?.cancel_requested) {
          if (auditRow?.id) {
            await supabaseAdmin
              .from("trail_export_downloads")
              .update({
                status: "canceled",
                truncated: true,
                filters: {
                  canceled: true,
                  reason: existing.cancel_reason,
                  exportKey: p.key,
                  jti: p.jti,
                  correlationIds: p.cids,
                } as never,
              })
              .eq("id", auditRow.id);
          }
          // Fecha o checkpoint e notifica o cancelamento (mesmo sem stream).
          await supabaseAdmin
            .from("export_checkpoints")
            .update({ status: "canceled", cancel_requested: false, updated_at: new Date().toISOString() })
            .eq("id", existing.id);
          await notifyExportDownloadOutcome(supabaseAdmin as never, {
            outcome: "canceled",
            exportKey: p.key,
            jti: p.jti,
            userId: p.uid,
            actorEmail: p.email,
            format: p.format,
            correlationIds: p.cids,
            interruptedCorrelationIds: p.cids,
            rowsIncluded: existing.rows_emitted ?? 0,
            rowsByCorrelation: (existing.rows_by_correlation ?? {}) as Record<string, number>,
            bytes: existing.bytes_emitted ?? 0,
            sha256: null,
            etag: existing.etag ?? null,
            reason: existing.cancel_reason ?? "cancelado no Admin",
          });
          return new Response("export canceled", {
            status: 409,
            headers: { "x-export-canceled": "1" },
          });

        }

        const resuming = p.resume && !!existing && existing.status !== "completed";
        let cursorCreatedAt: string | null = resuming ? existing?.cursor_created_at ?? null : null;
        let cursorId: string | null = resuming ? existing?.cursor_id ?? null : null;
        let cursorTable: TrailTable = (resuming ? existing?.cursor_table : null) === "notification_attempt_log_archive"
          ? "notification_attempt_log_archive"
          : "notification_attempt_log";
        const carriedRows = resuming ? existing?.rows_emitted ?? 0 : 0;
        const carriedBytes = resuming ? existing?.bytes_emitted ?? 0 : 0;
        const previousStatus: string | null = existing?.status ?? null;

        // Auditoria específica da retomada: cursor/checkpoint usado, quanto já
        // havia sido baixado e por que o download está sendo retomado.
        let resumeAuditId: string | null = null;
        if (resuming) {
          const reason =
            previousStatus === "failed"
              ? "retomada_apos_falha"
              : previousStatus === "partial"
                ? "retomada_apos_truncamento"
                : "retomada_download_interrompido";
          const { data: resumeRow } = await supabaseAdmin
            .from("export_resume_audit")
            .insert({
              user_id: p.uid,
              actor_email: p.email,
              export_key: p.key,
              jti: p.jti,
              checkpoint_id: existing?.id ?? null,
              cursor_created_at: cursorCreatedAt,
              cursor_id: cursorId,
              cursor_table: cursorTable,
              resumed_rows: carriedRows,
              resumed_bytes: carriedBytes,
              reason,
              previous_status: previousStatus,
              outcome: "running",
              correlation_ids: p.cids,
              format: p.format,
              client_ip: auditBase.client_ip,
              user_agent: auditBase.user_agent,
            })
            .select("id")
            .single();
          resumeAuditId = resumeRow?.id ?? null;
        }

        const checkpointBase = {
          user_id: p.uid,
          export_key: p.key,
          jti: p.jti,
          format: p.format,
          correlation_ids: p.cids,
          filters: {
            from: p.from,
            to: p.to,
            sources: p.sources,
            errorTypes: p.errorTypes,
            search: p.search,
            includeArchive: p.includeArchive,
          } as never,
        };

        const saveCheckpoint = async (patch: Record<string, unknown>) => {
          try {
            await supabaseAdmin
              .from("export_checkpoints")
              .upsert({ ...checkpointBase, ...patch }, { onConflict: "user_id,export_key" });
          } catch {
            /* checkpoint é best-effort: nunca interrompe o download */
          }
        };

        /** Lê a flag de cancelamento (checada entre páginas). */
        const cancelRequested = async (): Promise<string | null> => {
          try {
            const { data } = await supabaseAdmin
              .from("export_checkpoints")
              .select("cancel_requested, cancel_reason")
              .eq("user_id", p.uid)
              .eq("export_key", p.key)
              .maybeSingle();
            return data?.cancel_requested ? (data.cancel_reason ?? "cancelado") : null;
          } catch {
            return null;
          }
        };

        await saveCheckpoint({
          status: "running",
          cancel_requested: false,
          cursor_created_at: cursorCreatedAt,
          cursor_id: cursorId,
          cursor_table: cursorTable,
          rows_emitted: carriedRows,
          bytes_emitted: carriedBytes,
          last_error: null,
        });

        const wantTypes = p.errorTypes.length ? new Set(p.errorTypes) : null;
        const term = p.search?.toLowerCase() ?? null;

        /** Página por keyset: (created_at, id) > cursor. */
        const fetchPage = async (table: TrailTable, after: { at: string | null; id: string | null }) => {
          let q = supabaseAdmin
            .from(table)
            .select(
              "id, correlation_id, created_at, attempt_no, outcome, status_after, kind, source, backoff_ms, next_attempt_at, queue_item_id, error",
            )
            .in("correlation_id", p.cids)
            .order("created_at", { ascending: true })
            .order("id", { ascending: true })
            .limit(PAGE);
          if (p.from) q = q.gte("created_at", p.from);
          if (p.to) q = q.lte("created_at", p.to);
          if (p.sources.length) q = q.in("source", p.sources);
          if (after.at) {
            // keyset: linhas posteriores ao cursor (desempate por id)
            q = q.or(
              `created_at.gt.${after.at},and(created_at.eq.${after.at},id.gt.${after.id ?? "00000000-0000-0000-0000-000000000000"})`,
            );
          }
          const { data, error } = await q;
          if (error) throw new Error(error.message);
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
        const hasher = new Sha256Stream();
        const previousParts: ExportPart[] = Array.isArray(existing?.parts)
          ? (existing?.parts as ExportPart[])
          : [];
        const carriedByCid: Record<string, number> = resuming
          ? ((existing?.rows_by_correlation ?? {}) as Record<string, number>)
          : {};
        const rowsByCid: Record<string, number> = { ...carriedByCid };
        let emitted = 0;
        let bytes = 0;
        let truncated = false;
        let failure: string | null = null;
        let canceled: string | null = null;

        const tables: TrailTable[] = p.includeArchive
          ? ["notification_attempt_log", "notification_attempt_log_archive"]
          : ["notification_attempt_log"];
        // Ao retomar, pula as tabelas já concluídas.
        const startIdx = Math.max(0, tables.indexOf(cursorTable));
        const pending = tables.slice(startIdx);

        const stream = new ReadableStream<Uint8Array>({
          async start(controller) {
            const push = (text: string) => {
              const chunk = encoder.encode(text);
              bytes += chunk.byteLength;
              // Integridade: o hash acompanha exatamente o que foi entregue,
              // inclusive em downloads truncados ou cancelados.
              hasher.update(chunk);
              controller.enqueue(chunk);
            };

            // Cabeçalho só na primeira parte — retomada continua o arquivo.
            if (p.format === "csv") {
              if (!resuming) push(attemptsToCsv([]).replace(/\r\n$/, "\r\n"));
            } else {
              push(
                resuming
                  ? "["
                  : `{"generatedAt":${JSON.stringify(new Date().toISOString())},"correlationIds":${JSON.stringify(p.cids)},"jti":${JSON.stringify(p.jti)},"exportKey":${JSON.stringify(p.key)},"resumedFrom":${carriedRows},"limit":${p.limit},"attempts":[`,
              );
            }

            let skipped = resuming ? p.offset : 0; // ao retomar o offset já foi consumido
            let first = true;
            let sinceCheckpoint = 0;
            try {
              outer: for (const table of pending) {
                cursorTable = table;
                if (table !== (resuming ? existing?.cursor_table : null)) {
                  // nova tabela: reinicia o cursor
                  if (table !== tables[startIdx]) {
                    cursorCreatedAt = null;
                    cursorId = null;
                  }
                }
                for (;;) {
                  const page = await fetchPage(table, { at: cursorCreatedAt, id: cursorId });
                  if (page.length === 0) break;
                  for (const row of page) {
                    cursorCreatedAt = String(row.created_at);
                    cursorId = String(row.id);
                    if (!keep(row)) continue;
                    if (skipped < p.offset) {
                      skipped += 1;
                      continue;
                    }
                    if (emitted >= p.limit || bytes >= MAX_BYTES) {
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
                    const cid = String(row.correlation_id ?? "");
                    if (cid) rowsByCid[cid] = (rowsByCid[cid] ?? 0) + 1;
                    sinceCheckpoint += 1;
                    if (sinceCheckpoint >= CHECKPOINT_EVERY) {
                      sinceCheckpoint = 0;
                      await saveCheckpoint({
                        status: "running",
                        cursor_created_at: cursorCreatedAt,
                        cursor_id: cursorId,
                        cursor_table: cursorTable,
                        rows_emitted: carriedRows + emitted,
                        bytes_emitted: carriedBytes + bytes,
                      });
                      // Cancelamento cooperativo: checado a cada checkpoint.
                      const reason = await cancelRequested();
                      if (reason) {
                        canceled = reason;
                        truncated = true;
                        break outer;
                      }
                    }
                  }
                  if (page.length < PAGE) break;
                }
              }
              if (p.format === "json") {
                push(
                  resuming
                    ? "]"
                    : `],"rows":${emitted},"truncated":${truncated}}`,
                );
              }
            } catch (e) {
              failure = e instanceof Error ? e.message : String(e);
              truncated = true;
              if (p.format === "json") {
                push(resuming ? "]" : `],"rows":${emitted},"truncated":true,"error":${JSON.stringify(failure)}}`);
              }
            } finally {
              controller.close();
              const finalStatus = canceled
                ? "canceled"
                : failure
                  ? "failed"
                  : truncated
                    ? "partial"
                    : "completed";
              // --- integridade do conteúdo entregue -----------------------
              const sha256 = hasher.digestHex();
              const parts: ExportPart[] = [
                ...previousParts,
                {
                  index: previousParts.length,
                  sha256,
                  rows: emitted,
                  bytes,
                  status: finalStatus,
                  at: new Date().toISOString(),
                },
              ];
              const etag = computeExportEtag(parts);

              // Em qualquer interrupção o arquivo consolidado fica incompleto:
              // como as linhas saem em ordem cronológica (e não agrupadas por
              // correlação), nenhuma correlação pode ser dada como completa.
              const interrupted = finalStatus === "completed" ? [] : p.cids;
              const completedCids = finalStatus === "completed" ? p.cids : [];

              await saveCheckpoint({
                status: finalStatus,
                cursor_created_at: cursorCreatedAt,
                cursor_id: cursorId,
                cursor_table: cursorTable,
                rows_emitted: carriedRows + emitted,
                bytes_emitted: carriedBytes + bytes,
                last_error: failure ?? canceled,
                content_sha256: sha256,
                etag,
                parts: parts as never,
                rows_by_correlation: rowsByCid as never,
                completed_correlation_ids: completedCids,
                canceled_correlation_ids: interrupted,
              });
              if (auditRow?.id) {
                await supabaseAdmin
                  .from("trail_export_downloads")
                  .update({
                    rows_returned: emitted,
                    bytes,
                    truncated,
                    status: canceled ? "canceled" : failure ? "error" : "success",
                    content_sha256: sha256,
                    etag,
                    rows_by_correlation: rowsByCid as never,
                    completed_correlation_ids: completedCids,
                    canceled_correlation_ids: interrupted,
                  })
                  .eq("id", auditRow.id);
              }

              // --- notificação do desfecho (interna + webhook) -------------
              await notifyExportDownloadOutcome(supabaseAdmin as never, {
                outcome: finalStatus as "completed" | "partial" | "failed" | "canceled",
                userId: p.uid,
                actorEmail: p.email,
                exportKey: p.key,
                jti: p.jti,
                format: p.format,
                correlationIds: p.cids,
                interruptedCorrelationIds: interrupted,
                rowsIncluded: carriedRows + emitted,
                rowsByCorrelation: rowsByCid,
                bytes: carriedBytes + bytes,
                sha256,
                etag,
                reason: canceled ?? failure,
              });
              if (resumeAuditId) {
                await supabaseAdmin
                  .from("export_resume_audit")
                  .update({
                    outcome: finalStatus,
                    rows_added: emitted,
                    bytes_added: bytes,
                  })
                  .eq("id", resumeAuditId);
              }
            }
          },
        });

        const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
        const base =
          p.cids.length === 1
            ? `trilha-${p.cids[0].slice(0, 40)}-${stamp}`
            : `trilha-lote-${p.cids.length}-${stamp}`;
        const name = resuming ? `${base}-parte2` : base;

        return new Response(stream, {
          headers: {
            "Content-Type": p.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="${name}.${p.format}"`,
            "Cache-Control": "no-store",
            "x-export-jti": p.jti,
            "x-export-key": p.key,
            "x-export-resumed": resuming ? "1" : "0",
            "x-export-resumed-rows": String(carriedRows),
            "x-export-correlations": String(p.cids.length),
          },
        });
      },
    },
  },
});

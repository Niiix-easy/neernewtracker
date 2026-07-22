/**
 * Exports assíncronos (CSV/JSON) da timeline, do histórico de auditoria e
 * dos eventos suprimidos por janelas de manutenção. Registra progresso em
 * admin_export_jobs e mantém o conteúdo pronto para download (base64).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", { _user_id: userId, _role: "admin" });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

// --------- Params schemas -------------------------------------------------

const TimelineParams = z.object({
  connectionId: z.string().uuid(),
  category: z.string().default("any"),
  status: z.string().default("any"),
  search: z.string().optional(),
  sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 7),
  limit: z.number().int().min(1).max(10000).default(5000),
});

const AuditParams = z.object({
  connectionId: z.string().uuid(),
  action: z.string().max(80).optional(),
  actorId: z.string().uuid().optional(),
  search: z.string().max(200).optional(),
  sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 90),
  limit: z.number().int().min(1).max(10000).default(5000),
});

const SuppressedParams = z.object({
  connectionId: z.string().uuid(),
  category: z.string().default("any"),
  search: z.string().optional(),
  sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 7),
  limit: z.number().int().min(1).max(10000).default(5000),
});

const EnqueueSchema = z.object({
  kind: z.enum(["timeline", "audit", "suppressed"]),
  format: z.enum(["csv", "json"]),
  params: z.unknown(),
});

const ExportsAuditParams = z.object({
  actorId: z.string().uuid().optional(),
  sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 30),
  actions: z
    .array(z.enum(["admin_export_retry", "admin_export_cancel"]))
    .default(["admin_export_retry", "admin_export_cancel"]),
  statuses: z
    .array(z.enum(["queued", "running", "completed", "failed", "canceled"]))
    .optional(),
  exportKinds: z
    .array(z.enum(["timeline", "audit", "suppressed", "exports_audit"]))
    .optional(),
  limit: z.number().int().min(1).max(10000).default(5000),
});

// --------- Helpers --------------------------------------------------------

function csvEscape(v: any): string {
  return `"${String(v ?? "").replace(/"/g, '""')}"`;
}

function toCsv(rows: Array<Record<string, any>>, headers: string[]): string {
  const head = headers.join(",");
  const body = rows.map((r) => headers.map((h) => csvEscape(r[h])).join(",")).join("\n");
  return `${head}\n${body}`;
}

function b64encode(s: string): string {
  // eslint-disable-next-line no-undef
  return Buffer.from(s, "utf-8").toString("base64");
}

function categorizeError(msg: string | null): string {
  const m = (msg ?? "").toLowerCase();
  if (!m) return "other";
  if (/(401|403|unauthor|forbidden|token|invalid_grant)/.test(m)) return "auth";
  if (/(429|rate.?limit|too many)/.test(m)) return "rate_limit";
  if (/(timeout|timed.?out|etimedout)/.test(m)) return "timeout";
  if (/(validation|schema|zod|invalid.?payload)/.test(m)) return "validation";
  if (/(econn|enotfound|network|fetch failed)/.test(m)) return "network";
  return "other";
}

async function insertAudit(
  supabase: any,
  actorId: string,
  action: string,
  details: string,
  payload: Record<string, any>,
) {
  await supabase.from("admin_sensitive_audit").insert({
    action,
    actor_id: actorId,
    route: "/admin/exports",
    target: "admin_export_jobs",
    details,
    payload,
  });
}

// --------- Enqueue --------------------------------------------------------

export const enqueueAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => EnqueueSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    const params =
      data.kind === "timeline"
        ? TimelineParams.parse(data.params)
        : data.kind === "audit"
          ? AuditParams.parse(data.params)
          : SuppressedParams.parse(data.params);

    const filename = `${data.kind}-${(params as any).connectionId}-${Date.now()}.${data.format}`;

    const { data: job, error } = await context.supabase
      .from("admin_export_jobs")
      .insert({
        user_id: context.userId,
        connection_id: (params as any).connectionId,
        kind: data.kind,
        format: data.format,
        params: params as any,
        status: "queued",
        filename,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);

    try {
      await runExportJob(context.supabase, job.id);
    } catch {
      // status/erro já persistido em runExportJob
    }

    return { jobId: job.id };
  });

async function isCanceled(supabase: any, jobId: string): Promise<boolean> {
  const { data } = await supabase
    .from("admin_export_jobs")
    .select("cancel_requested,status")
    .eq("id", jobId)
    .maybeSingle();
  return !!data && (data.cancel_requested === true || data.status === "canceled");
}

async function runExportJob(supabase: any, jobId: string) {
  const started = new Date().toISOString();
  await supabase.from("admin_export_jobs").update({ status: "running", started_at: started }).eq("id", jobId);

  try {
    if (await isCanceled(supabase, jobId)) {
      await supabase
        .from("admin_export_jobs")
        .update({ status: "canceled", finished_at: new Date().toISOString() })
        .eq("id", jobId);
      return;
    }
    const { data: job, error: jErr } = await supabase
      .from("admin_export_jobs")
      .select("*")
      .eq("id", jobId)
      .single();
    if (jErr || !job) throw new Error(jErr?.message ?? "job_not_found");

    let rows: any[] = [];
    let headers: string[] = [];

    if (job.kind === "timeline" || job.kind === "suppressed") {
      const p =
        job.kind === "timeline"
          ? (job.params as z.infer<typeof TimelineParams>)
          : (job.params as z.infer<typeof SuppressedParams>);
      const since = new Date(Date.now() - p.sinceHours * 3600 * 1000).toISOString();
      let q = supabase
        .from("marketplace_sync_runs")
        .select("id, status, kind, attempt, max_attempts, started_at, finished_at, duration_ms, error_message, next_retry_at")
        .eq("connection_id", p.connectionId)
        .gte("started_at", since)
        .order("started_at", { ascending: false })
        .limit(p.limit);
      if (job.kind === "timeline" && (p as any).status && (p as any).status !== "any") {
        q = q.eq("status", (p as any).status);
      }
      if (p.search) q = q.ilike("error_message", `%${p.search}%`);
      const { data: runs, error } = await q;
      if (error) throw new Error(error.message);

      const { data: windows } = await supabase
        .from("marketplace_maintenance_windows")
        .select("id, starts_at, ends_at, reason, suppress_alerts, suppress_retries")
        .eq("connection_id", p.connectionId);

      const mapped = (runs ?? []).map((r: any) => {
        const cat = r.status === "failed" ? categorizeError(r.error_message) : "";
        const withinMaintenance = (windows ?? []).some(
          (w: any) => r.started_at >= w.starts_at && r.started_at <= w.ends_at,
        );
        return {
          id: r.id,
          started_at: r.started_at,
          finished_at: r.finished_at,
          status: r.status,
          event: r.status === "failed" ? "error" : (r.attempt ?? 1) > 1 && r.status === "success" ? "recovery" : r.status,
          category: cat,
          kind: r.kind,
          attempt: r.attempt ?? 1,
          max_attempts: r.max_attempts ?? 1,
          duration_ms: r.duration_ms ?? 0,
          error_message: r.error_message ?? "",
          in_maintenance: withinMaintenance ? "yes" : "no",
        };
      });

      // Para o kind "suppressed" mantemos apenas os eventos dentro de janelas
      // de manutenção e aplicamos filtro por categoria quando indicado.
      rows =
        job.kind === "suppressed"
          ? mapped.filter((r: any) => {
              if (r.in_maintenance !== "yes") return false;
              if ((p as any).category && (p as any).category !== "any") {
                const cat = r.category || (r.status === "failed" ? "other" : "");
                if (cat !== (p as any).category) return false;
              }
              return true;
            })
          : mapped;

      headers = [
        "id",
        "started_at",
        "finished_at",
        "status",
        "event",
        "category",
        "kind",
        "attempt",
        "max_attempts",
        "duration_ms",
        "error_message",
        "in_maintenance",
      ];
    } else if (job.kind === "audit") {
      const p = job.params as z.infer<typeof AuditParams>;
      const since = new Date(Date.now() - p.sinceHours * 3600 * 1000).toISOString();
      let q = supabase
        .from("admin_sensitive_audit")
        .select("id, action, actor_id, route, target, details, payload, created_at")
        .gte("created_at", since)
        .contains("payload", { connection_id: p.connectionId })
        .order("created_at", { ascending: false })
        .limit(p.limit);
      if (p.action) q = q.eq("action", p.action);
      if (p.actorId) q = q.eq("actor_id", p.actorId);
      if (p.search) q = q.ilike("details", `%${p.search}%`);
      const { data: items, error } = await q;
      if (error) throw new Error(error.message);

      rows = (items ?? []).map((i: any) => ({
        id: i.id,
        created_at: i.created_at,
        action: i.action,
        actor_id: i.actor_id ?? "",
        route: i.route ?? "",
        target: i.target ?? "",
        details: i.details ?? "",
        payload: typeof i.payload === "object" ? JSON.stringify(i.payload) : String(i.payload ?? ""),
      }));
      headers = ["id", "created_at", "action", "actor_id", "route", "target", "details", "payload"];
    } else {
      // exports_audit — histórico de auditoria das ações do painel de exports
      const p = job.params as z.infer<typeof ExportsAuditParams>;
      const since = new Date(Date.now() - p.sinceHours * 3600 * 1000).toISOString();
      let q = supabase
        .from("admin_sensitive_audit")
        .select("id, action, actor_id, route, target, details, payload, created_at")
        .in("action", p.actions)
        .gte("created_at", since)
        .order("created_at", { ascending: false })
        .limit(p.limit);
      if (p.actorId) q = q.eq("actor_id", p.actorId);
      const { data: items, error } = await q;
      if (error) throw new Error(error.message);

      rows = (items ?? [])
        .map((i: any) => {
          const pl = (i.payload ?? {}) as Record<string, any>;
          return {
            id: i.id,
            created_at: i.created_at,
            action: i.action,
            actor_id: i.actor_id ?? "",
            job_id: pl.job_id ?? "",
            connection_id: pl.connection_id ?? "",
            export_kind: pl.kind ?? "",
            format: pl.format ?? "",
            trigger: pl.trigger ?? "",
            previous_status: pl.previous_status ?? "",
            reason: pl.reason ?? "",
            details: i.details ?? "",
            payload: JSON.stringify(pl),
          };
        })
        .filter((r: any) => {
          if (p.statuses && p.statuses.length > 0 && !p.statuses.includes(r.previous_status)) return false;
          if (p.exportKinds && p.exportKinds.length > 0 && !p.exportKinds.includes(r.export_kind)) return false;
          return true;
        });
      headers = [
        "id",
        "created_at",
        "action",
        "actor_id",
        "job_id",
        "connection_id",
        "export_kind",
        "format",
        "trigger",
        "previous_status",
        "reason",
        "details",
        "payload",
      ];
    }

    if (await isCanceled(supabase, jobId)) {
      await supabase
        .from("admin_export_jobs")
        .update({ status: "canceled", finished_at: new Date().toISOString() })
        .eq("id", jobId);
      return;
    }

    const content =
      job.format === "csv" ? toCsv(rows, headers) : JSON.stringify({ rows, generatedAt: new Date().toISOString() }, null, 2);
    const encoded = b64encode(content);

    await supabase
      .from("admin_export_jobs")
      .update({
        status: "completed",
        content: encoded,
        row_count: rows.length,
        size_bytes: content.length,
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
  } catch (e) {
    await supabase
      .from("admin_export_jobs")
      .update({
        status: "failed",
        error_message: e instanceof Error ? e.message : String(e),
        finished_at: new Date().toISOString(),
      })
      .eq("id", jobId);
  }
}

// --------- List / Get / Download / Delete / Retry / Cancel ---------------

export const listAdminExports = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        connectionId: z.string().uuid().optional(),
        kind: z.enum(["timeline", "audit", "suppressed"]).optional(),
        mine: z.boolean().optional(),
        limit: z.number().int().min(1).max(200).default(50),
      })
      .parse(d ?? {}),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase
      .from("admin_export_jobs")
      .select(
        "id, kind, format, status, row_count, size_bytes, filename, error_message, started_at, finished_at, created_at, connection_id, params, user_id, cancel_requested",
      )
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.connectionId) q = q.eq("connection_id", data.connectionId);
    if (data.kind) q = q.eq("kind", data.kind);
    if (data.mine) q = q.eq("user_id", context.userId);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

export const getAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("admin_export_jobs")
      .select(
        "id, kind, format, status, row_count, size_bytes, filename, error_message, started_at, finished_at, created_at, connection_id, params",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("not_found");
    return row;
  });

// Downloads expiram 24h após o job concluir. Depois disso o admin precisa re-gerar.
const DOWNLOAD_TTL_MS = 24 * 60 * 60 * 1000;

export const downloadAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("admin_export_jobs")
      .select("filename, format, content, status, finished_at")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!row) throw new Error("not_found");
    if (row.status !== "completed") throw new Error("not_ready");
    if (row.finished_at) {
      const finishedMs = new Date(row.finished_at).getTime();
      if (Date.now() - finishedMs > DOWNLOAD_TTL_MS) {
        throw new Error("download_expired");
      }
    }
    const expiresAt = row.finished_at
      ? new Date(new Date(row.finished_at).getTime() + DOWNLOAD_TTL_MS).toISOString()
      : null;
    return { filename: row.filename, format: row.format, content: row.content, expires_at: expiresAt };
  });

export const retryAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: job, error } = await context.supabase
      .from("admin_export_jobs")
      .select("id, status, kind, format, connection_id, params, error_message, finished_at")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) throw new Error("not_found");
    if (job.status !== "failed" && job.status !== "completed" && job.status !== "canceled") {
      throw new Error(`cannot_retry_${job.status}`);
    }
    const wasExpired =
      job.status === "completed" &&
      job.finished_at &&
      Date.now() - new Date(job.finished_at).getTime() > DOWNLOAD_TTL_MS;
    const trigger = job.status === "failed" ? "retry_failed" : wasExpired ? "regen_expired" : "regen";

    await context.supabase
      .from("admin_export_jobs")
      .update({
        status: "queued",
        error_message: null,
        content: null,
        row_count: 0,
        size_bytes: 0,
        started_at: null,
        finished_at: null,
        cancel_requested: false,
      })
      .eq("id", data.id);

    await insertAudit(
      context.supabase,
      context.userId,
      "admin_export_retry",
      `Re-tentativa de export ${job.kind}/${job.format} (${trigger})${data.reason ? ` — ${data.reason}` : ""}`,
      {
        job_id: job.id,
        connection_id: job.connection_id,
        kind: job.kind,
        format: job.format,
        trigger,
        previous_status: job.status,
        previous_error: job.error_message ?? null,
        reason: data.reason ?? null,
        params: job.params,
        at: new Date().toISOString(),
      },
    );

    try {
      await runExportJob(context.supabase, data.id);
    } catch {
      // erro já persistido em runExportJob
    }
    return { jobId: data.id };
  });

export const cancelAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ id: z.string().uuid(), reason: z.string().max(500).optional() }).parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: job, error } = await context.supabase
      .from("admin_export_jobs")
      .select("id, status, kind, format, connection_id")
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) throw new Error("not_found");
    if (job.status !== "queued" && job.status !== "running") {
      throw new Error(`cannot_cancel_${job.status}`);
    }
    // Sinaliza cancelamento e marca canceled imediatamente — runExportJob
    // também respeita esse sinal se ainda estiver em execução.
    await context.supabase
      .from("admin_export_jobs")
      .update({
        cancel_requested: true,
        status: "canceled",
        finished_at: new Date().toISOString(),
        error_message: data.reason ? `Cancelado: ${data.reason}` : "Cancelado pelo admin",
      })
      .eq("id", data.id);

    await insertAudit(
      context.supabase,
      context.userId,
      "admin_export_cancel",
      `Cancelou export ${job.kind}/${job.format}${data.reason ? ` — ${data.reason}` : ""}`,
      {
        job_id: job.id,
        connection_id: job.connection_id,
        kind: job.kind,
        format: job.format,
        previous_status: job.status,
        reason: data.reason ?? null,
        at: new Date().toISOString(),
      },
    );
    return { ok: true };
  });

export const deleteAdminExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { error } = await context.supabase.from("admin_export_jobs").delete().eq("id", data.id);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

// --------- Details (job + histórico de transições/auditoria) --------------

export const getAdminExportDetails = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: job, error } = await context.supabase
      .from("admin_export_jobs")
      .select(
        "id, kind, format, status, row_count, size_bytes, filename, error_message, started_at, finished_at, created_at, updated_at, connection_id, params, user_id, cancel_requested",
      )
      .eq("id", data.id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (!job) throw new Error("not_found");

    const { data: audit } = await context.supabase
      .from("admin_sensitive_audit")
      .select("id, action, actor_id, details, payload, created_at")
      .contains("payload", { job_id: data.id })
      .order("created_at", { ascending: false })
      .limit(200);

    // Reconstrói uma timeline mínima de transições a partir dos timestamps do job
    // e complementa com as ações registradas (retry/cancel).
    const transitions: Array<{ at: string; status: string; source: string; note?: string }> = [];
    if (job.created_at) transitions.push({ at: job.created_at, status: "queued", source: "system" });
    if (job.started_at) transitions.push({ at: job.started_at, status: "running", source: "system" });
    if (job.finished_at)
      transitions.push({
        at: job.finished_at,
        status: job.status,
        source: "system",
        note: job.error_message ?? undefined,
      });
    for (const a of audit ?? []) {
      const pl = (a.payload ?? {}) as Record<string, any>;
      transitions.push({
        at: a.created_at,
        status: a.action === "admin_export_cancel" ? "canceled" : "queued",
        source: `admin:${a.actor_id ?? "?"}`,
        note: pl.reason ?? a.details ?? undefined,
      });
    }
    transitions.sort((a, b) => new Date(a.at).getTime() - new Date(b.at).getTime());

    return { job, audit: audit ?? [], transitions };
  });

// --------- Bulk cancel / retry --------------------------------------------

const BulkItem = z.object({ id: z.string().uuid(), reason: z.string().max(500).optional() });

export const bulkCancelAdminExports = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ items: z.array(BulkItem).min(1).max(100) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const item of data.items) {
      try {
        const { data: job, error } = await context.supabase
          .from("admin_export_jobs")
          .select("id, status, kind, format, connection_id")
          .eq("id", item.id)
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!job) throw new Error("not_found");
        if (job.status !== "queued" && job.status !== "running") {
          throw new Error(`cannot_cancel_${job.status}`);
        }
        await context.supabase
          .from("admin_export_jobs")
          .update({
            cancel_requested: true,
            status: "canceled",
            finished_at: new Date().toISOString(),
            error_message: item.reason ? `Cancelado: ${item.reason}` : "Cancelado pelo admin (lote)",
          })
          .eq("id", item.id);
        await insertAudit(
          context.supabase,
          context.userId,
          "admin_export_cancel",
          `Cancelou export ${job.kind}/${job.format} (lote)${item.reason ? ` — ${item.reason}` : ""}`,
          {
            job_id: job.id,
            connection_id: job.connection_id,
            kind: job.kind,
            format: job.format,
            previous_status: job.status,
            reason: item.reason ?? null,
            bulk: true,
            at: new Date().toISOString(),
          },
        );
        results.push({ id: item.id, ok: true });
      } catch (e) {
        results.push({ id: item.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { results };
  });

export const bulkRetryAdminExports = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ items: z.array(BulkItem).min(1).max(50) }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const results: Array<{ id: string; ok: boolean; error?: string }> = [];
    for (const item of data.items) {
      try {
        const { data: job, error } = await context.supabase
          .from("admin_export_jobs")
          .select("id, status, kind, format, connection_id, params, error_message, finished_at")
          .eq("id", item.id)
          .maybeSingle();
        if (error) throw new Error(error.message);
        if (!job) throw new Error("not_found");
        if (job.status !== "failed" && job.status !== "completed" && job.status !== "canceled") {
          throw new Error(`cannot_retry_${job.status}`);
        }
        const wasExpired =
          job.status === "completed" &&
          job.finished_at &&
          Date.now() - new Date(job.finished_at).getTime() > DOWNLOAD_TTL_MS;
        const trigger = job.status === "failed" ? "retry_failed" : wasExpired ? "regen_expired" : "regen";

        await context.supabase
          .from("admin_export_jobs")
          .update({
            status: "queued",
            error_message: null,
            content: null,
            row_count: 0,
            size_bytes: 0,
            started_at: null,
            finished_at: null,
            cancel_requested: false,
          })
          .eq("id", item.id);

        await insertAudit(
          context.supabase,
          context.userId,
          "admin_export_retry",
          `Re-tentativa de export ${job.kind}/${job.format} (lote:${trigger})${item.reason ? ` — ${item.reason}` : ""}`,
          {
            job_id: job.id,
            connection_id: job.connection_id,
            kind: job.kind,
            format: job.format,
            trigger,
            previous_status: job.status,
            previous_error: job.error_message ?? null,
            reason: item.reason ?? null,
            bulk: true,
            at: new Date().toISOString(),
          },
        );

        try {
          await runExportJob(context.supabase, item.id);
        } catch {
          /* já persistido */
        }
        results.push({ id: item.id, ok: true });
      } catch (e) {
        results.push({ id: item.id, ok: false, error: e instanceof Error ? e.message : String(e) });
      }
    }
    return { results };
  });

// --------- Enqueue exports_audit (histórico do painel de exports) ---------

export const enqueueExportsAuditExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z
      .object({
        format: z.enum(["csv", "json"]),
        actorId: z.string().uuid().optional(),
        sinceHours: z.number().int().min(1).max(24 * 365).default(24 * 30),
        actions: z
          .array(z.enum(["admin_export_retry", "admin_export_cancel"]))
          .default(["admin_export_retry", "admin_export_cancel"]),
        statuses: z
          .array(z.enum(["queued", "running", "completed", "failed", "canceled"]))
          .optional(),
        exportKinds: z
          .array(z.enum(["timeline", "audit", "suppressed", "exports_audit"]))
          .optional(),
      })
      .parse(d),
  )
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const params = ExportsAuditParams.parse({
      actorId: data.actorId,
      sinceHours: data.sinceHours,
      actions: data.actions,
      statuses: data.statuses,
      exportKinds: data.exportKinds,
    });
    const filename = `exports-audit-${Date.now()}.${data.format}`;
    const { data: job, error } = await context.supabase
      .from("admin_export_jobs")
      .insert({
        user_id: context.userId,
        connection_id: null,
        kind: "exports_audit",
        format: data.format,
        params,
        status: "queued",
        filename,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    try {
      await runExportJob(context.supabase, job.id);
    } catch {
      /* já persistido */
    }
    return { jobId: job.id };
  });

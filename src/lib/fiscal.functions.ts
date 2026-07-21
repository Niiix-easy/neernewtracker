/**
 * Integração fiscal (Focus NFe).
 *
 * Nota sobre "API oficial da SEFAZ": integração direta com as 27 SEFAZs
 * estaduais exige assinatura XMLDSig com certificado A1/A3 (PKCS#12) via
 * SOAP — não roda no Worker do Lovable Cloud (sem libs nativas de crypto
 * XML). O caminho suportado é gateway fiscal (Focus NFe), que já cuida da
 * assinatura, comunicação com cada SEFAZ e contingência SVC.
 *
 * O token da API (FOCUS_NFE_TOKEN) fica em secrets — usado como usuário
 * do HTTP Basic Auth. O certificado A1 é enviado pelo painel do próprio
 * Focus NFe.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import { normalizeFiscalDeepLink } from "@/lib/fiscal-deeplink";
import {
  FiscalExportRequestSchema,
  FISCAL_TEST_CSV_HEADERS,
  FISCAL_FAILURE_CSV_HEADERS,
} from "@/lib/fiscal-export-contract";

/**
 * Aplica exatamente a mesma normalização/redaction do banner do UI ao
 * `deliveryId` antes de compor a query. Retorna string vazia quando o
 * valor não passa na validação canônica (charset/tamanho) — o caller
 * DEVE tratar isso como "sem filtro" e o valor efetivo é ecoado no
 * response como `normalizedDeliveryId`.
 */
function normalizeDeliveryIdForQuery(raw: string | undefined): string {
  if (!raw) return "";
  const res = normalizeFiscalDeepLink(
    { deliveryId: raw, deliveryIdMode: "exact", onlyErrors: "false" },
    { deliveryId: true, deliveryIdMode: false, onlyErrors: false },
  );
  return res.safe.deliveryId;
}

const BASES = {
  homologacao: "https://homologacao.focusnfe.com.br",
  producao: "https://api.focusnfe.com.br",
} as const;

type Env = keyof typeof BASES;

function auth(token: string): string {
  return `Basic ${btoa(`${token}:`)}`;
}

async function focusFetch(env: Env, path: string, tokenOverride?: string, init: RequestInit = {}) {
  const token = tokenOverride ?? process.env.FOCUS_NFE_TOKEN;
  if (!token) throw new Error("FOCUS_NFE_TOKEN não configurado.");
  const url = `${BASES[env]}${path}`;
  const started = Date.now();
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: auth(token),
      "Content-Type": "application/json",
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let body: unknown = text;
  try { body = text ? JSON.parse(text) : null; } catch { /* keep as text */ }
  return { ok: res.ok, status: res.status, body, url, latency: Date.now() - started };
}

function humanize(status: number, body: unknown): string {
  const raw = typeof body === "string" ? body : JSON.stringify(body ?? {});
  const snippet = raw.slice(0, 200);
  if (status === 401) return `HTTP 401 — token inválido ou expirado. Atualize o FOCUS_NFE_TOKEN. ${snippet}`;
  if (status === 403) return `HTTP 403 — token sem permissão para o ambiente/empresa. ${snippet}`;
  if (status === 404) return `HTTP 404 — endpoint não encontrado (verifique ambiente). ${snippet}`;
  if (status >= 500) return `HTTP ${status} — Focus NFe indisponível. ${snippet}`;
  return `HTTP ${status} · ${snippet}`;
}

// Envia alerta no Slack para falhas fiscais. Best-effort — nunca lança.
async function sendFiscalSlackAlert(title: string, fields: Record<string, string | number | null | undefined>) {
  const url = process.env.FISCAL_ALERTS_SLACK_WEBHOOK_URL ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
  if (!url) return;
  const appUrl = process.env.PUBLIC_APP_URL ?? "https://nertracker.lovable.app";
  const body = {
    text: `🧾 Fiscal (Focus NFe) — ${title}`,
    blocks: [
      { type: "header", text: { type: "plain_text", text: `🧾 ${title}` } },
      {
        type: "section",
        fields: Object.entries(fields)
          .filter(([, v]) => v !== undefined && v !== null && v !== "")
          .slice(0, 10)
          .map(([k, v]) => ({ type: "mrkdwn", text: `*${k}:*\n${String(v).slice(0, 300)}` })),
      },
      {
        type: "actions",
        elements: [
          { type: "button", text: { type: "plain_text", text: "Abrir /admin/fiscal-sefaz" }, url: `${appUrl}/admin/fiscal-sefaz`, style: "primary" },
        ],
      },
    ],
  };
  try {
    await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  } catch (e) {
    console.error("[fiscal] slack error:", e);
  }
}

// Registra falha em admin_sensitive_audit para rastreabilidade (best-effort)
// e dispara alerta no Slack.
async function auditFocusFailure(
  supabase: any, actorId: string,
  action: string, env: Env, endpoint: string, statusCode: number | null, message: string,
) {
  try {
    await supabase.from("admin_sensitive_audit").insert({
      actor_id: actorId,
      action,
      route: "/admin/fiscal-sefaz",
      target: "focus_nfe",
      details: `env=${env} endpoint=${endpoint} status=${statusCode ?? "n/a"}`,
      payload: { environment: env, endpoint, status_code: statusCode, message: message.slice(0, 500) } as any,
    });
  } catch { /* ignore */ }
  // Slack alert por falha individual (best-effort, não bloqueia)
  void sendFiscalSlackAlert(action, {
    Ambiente: env,
    Endpoint: endpoint,
    "HTTP status": statusCode ?? "n/a",
    Detalhe: message.slice(0, 400),
  });
}


export const getFiscalConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data } = await context.supabase
      .from("fiscal_config").select("*")
      .order("created_at", { ascending: true }).limit(1).maybeSingle();
    return { config: data ?? null, hasToken: Boolean(process.env.FOCUS_NFE_TOKEN) };
  });

const SaveSchema = z.object({
  environment: z.enum(["homologacao", "producao"]),
  cnpj: z.string().max(20).nullable().optional(),
  razao_social: z.string().max(200).nullable().optional(),
  certificate_uploaded: z.boolean().optional(),
  certificate_expires_at: z.string().datetime().nullable().optional(),
});

export const saveFiscalConfig = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => SaveSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: existing } = await context.supabase
      .from("fiscal_config").select("id").limit(1).maybeSingle();
    const row = { ...data, updated_by: context.userId };
    if (existing?.id) {
      const { error } = await context.supabase.from("fiscal_config").update(row).eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { id: existing.id };
    }
    const { data: ins, error } = await context.supabase
      .from("fiscal_config").insert(row).select("id").single();
    if (error) throw new Error(error.message);
    return { id: ins.id };
  });

async function runTest(env: Env, tokenOverride?: string) {
  const endpoint = "/v2/empresas";
  try {
    const r = await focusFetch(env, endpoint, tokenOverride);
    return {
      ok: r.ok, status_code: r.status, endpoint, latency_ms: r.latency, environment: env,
      detail: r.ok ? `Conectado em ${r.latency}ms · ${env}` : humanize(r.status, r.body),
    };
  } catch (e: any) {
    return {
      ok: false, status_code: null as number | null, endpoint, latency_ms: null, environment: env,
      detail: String(e?.message ?? e),
    };
  }
}

export const testFiscalConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: cfg } = await context.supabase
      .from("fiscal_config").select("*").limit(1).maybeSingle();
    const env: Env = (cfg?.environment as Env) ?? "homologacao";
    const r = await runTest(env);

    await context.supabase.from("fiscal_test_logs").insert({
      actor_id: context.userId, environment: env, endpoint: r.endpoint,
      status_code: r.status_code, ok: r.ok, latency_ms: r.latency_ms, detail: r.detail.slice(0, 1000),
    });
    if (cfg?.id) {
      await context.supabase.from("fiscal_config").update({
        last_test_at: new Date().toISOString(),
        last_test_status: r.ok ? "ok" : "error",
        last_test_detail: r.detail.slice(0, 500),
      }).eq("id", cfg.id);
    }
    if (!r.ok) {
      await auditFocusFailure(context.supabase, context.userId,
        "fiscal_test_failed", env, r.endpoint, r.status_code, r.detail);
    }
    return { status: r.ok ? "ok" : "error", detail: r.detail, environment: env, statusCode: r.status_code };
  });

// Valida um token colado pelo admin SEM salvar. O admin depois usa o
// secret manager para persistir como FOCUS_NFE_TOKEN.
export const validateFiscalToken = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    token: z.string().trim().min(10, "Token muito curto").max(200),
    environment: z.enum(["homologacao", "producao"]).default("homologacao"),
  }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const r = await runTest(data.environment, data.token);
    await context.supabase.from("fiscal_test_logs").insert({
      actor_id: context.userId, environment: data.environment, endpoint: r.endpoint + " (validate)",
      status_code: r.status_code, ok: r.ok, latency_ms: r.latency_ms, detail: r.detail.slice(0, 1000),
    });
    if (!r.ok) {
      await auditFocusFailure(context.supabase, context.userId,
        "fiscal_token_validate_failed", data.environment, r.endpoint, r.status_code, r.detail);
    }
    return { ok: r.ok, statusCode: r.status_code, detail: r.detail, environment: data.environment };
  });

const LogsQuerySchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(20),
  search: z.string().trim().max(200).optional(),
  environment: z.enum(["homologacao", "producao", "all"]).default("all"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  onlyErrors: z.boolean().optional(),
  deliveryId: z.string().trim().max(200).optional(),
  // "exact" (padrão, mais preciso) vs "contains" (busca parcial ILIKE).
  deliveryIdMode: z.enum(["exact", "contains"]).default("exact"),
});

export const listFiscalTestLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => LogsQuerySchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase
      .from("fiscal_test_logs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false })
      .range(from, to);
    if (data.environment !== "all") q = q.eq("environment", data.environment);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.onlyErrors) q = q.eq("ok", false);
    if (data.search) {
      const s = data.search.replace(/[%_]/g, "\\$&");
      const asNumber = Number(s);
      const filters = [
        `endpoint.ilike.%${s}%`,
        `detail.ilike.%${s}%`,
        `delivery_id.ilike.%${s}%`,
      ];
      if (!Number.isNaN(asNumber) && Number.isInteger(asNumber)) filters.push(`status_code.eq.${asNumber}`);
      q = q.or(filters.join(","));
    }
    const normalizedDelivery = normalizeDeliveryIdForQuery(data.deliveryId);
    if (normalizedDelivery) {
      if (data.deliveryIdMode === "contains") {
        const s = normalizedDelivery.replace(/[%_]/g, "\\$&");
        q = q.ilike("delivery_id", `%${s}%`);
      } else {
        q = q.eq("delivery_id", normalizedDelivery);
      }
    }
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return {
      items: rows ?? [],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
      normalizedDeliveryId: normalizedDelivery || undefined,
    };
  });

const FailureQuerySchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(20),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  environment: z.enum(["homologacao", "producao", "all"]).default("all"),
});

export const listFiscalFailureLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => FailureQuerySchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase
      .from("admin_sensitive_audit")
      .select("id, created_at, action, actor_id, details, payload", { count: "exact" })
      .eq("target", "focus_nfe")
      .order("created_at", { ascending: false })
      .range(from, to);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.environment !== "all") q = q.eq("payload->>environment", data.environment);
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return {
      items: rows ?? [],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
    };
  });

const ExportSchema = z.object({
  kind: z.enum(["test", "failure"]),
  format: z.enum(["csv", "json"]),
  environment: z.enum(["homologacao", "producao", "all"]).default("all"),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  onlyErrors: z.boolean().optional(),
  deliveryId: z.string().trim().max(200).optional(),
  deliveryIdMode: z.enum(["exact", "contains"]).default("exact"),
});

function csvEscape(v: unknown): string {
  if (v === null || v === undefined) return "";
  let s = typeof v === "string" ? v : JSON.stringify(v);
  if (s.length > 0 && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n;]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

// Nome com data/hora (YYYYMMDD-HHMMSS) e sufixo "only-errors" quando
// aplicável, para facilitar auditoria e organização dos downloads.
function buildFilename(kind: "test" | "failure", format: "csv" | "json", onlyErrors: boolean, env: string): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const stamp = `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}`;
  const bits = [
    kind === "test" ? "fiscal-test-logs" : "fiscal-failures",
    env !== "all" ? env : null,
    onlyErrors ? "only-errors" : null,
    stamp,
  ].filter(Boolean).join("-");
  return `${bits}.${format}`;
}

export const exportFiscalLogs = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => ExportSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const MAX = 5000;
    const onlyErrors = Boolean(data.onlyErrors);

    if (data.kind === "test") {
      let q = context.supabase.from("fiscal_test_logs").select("*")
        .order("created_at", { ascending: false }).limit(MAX);
      if (data.environment !== "all") q = q.eq("environment", data.environment);
      if (data.from) q = q.gte("created_at", data.from);
      if (data.to) q = q.lte("created_at", data.to);
      if (onlyErrors) q = q.eq("ok", false);
      if (data.deliveryId) {
        if (data.deliveryIdMode === "contains") {
          const s = data.deliveryId.replace(/[%_]/g, "\\$&");
          q = q.ilike("delivery_id", `%${s}%`);
        } else {
          q = q.eq("delivery_id", data.deliveryId);
        }
      }
      const { data: rows, error } = await q;
      if (error) throw new Error(error.message);
      const items = rows ?? [];
      const filename = buildFilename("test", data.format, onlyErrors, data.environment);
      if (data.format === "json") {
        return { filename, contentType: "application/json", body: JSON.stringify(items, null, 2) };
      }
      const cols = ["created_at", "environment", "endpoint", "ok", "status_code", "latency_ms", "delivery_id", "job_id", "detail"];
      const head = cols.join(",");
      const body = items.map((r: any) => cols.map((c) => csvEscape(r[c])).join(",")).join("\n");
      return { filename, contentType: "text/csv;charset=utf-8", body: `${head}\n${body}\n` };
    }

    // failures — "only errors" é implícito (todas as linhas já são falhas).
    let q = context.supabase.from("admin_sensitive_audit")
      .select("id, created_at, action, actor_id, details, payload")
      .eq("target", "focus_nfe")
      .order("created_at", { ascending: false }).limit(MAX);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.environment !== "all") q = q.eq("payload->>environment", data.environment);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
    const items = rows ?? [];
    const filename = buildFilename("failure", data.format, true, data.environment);
    if (data.format === "json") {
      return { filename, contentType: "application/json", body: JSON.stringify(items, null, 2) };
    }
    const cols = ["created_at", "action", "environment", "endpoint", "status_code", "message", "actor_id"];
    const head = cols.join(",");
    const body = items.map((r: any) => {
      const p = r.payload ?? {};
      const flat: Record<string, unknown> = {
        created_at: r.created_at, action: r.action, actor_id: r.actor_id,
        environment: p.environment, endpoint: p.endpoint, status_code: p.status_code, message: p.message,
      };
      return cols.map((c) => csvEscape(flat[c])).join(",");
    }).join("\n");
    return { filename, contentType: "text/csv;charset=utf-8", body: `${head}\n${body}\n` };
  });



// Retorna:
// - `byDayStatus`: contagem de ok/erro por dia nos últimos N dias
// - `topDeliveries`: Delivery IDs com mais falhas na janela
// Usado no painel de tendências do /admin/fiscal-sefaz.
const TrendSchema = z.object({
  days: z.number().int().min(1).max(90).default(14),
});

export const getFiscalTrend = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => TrendSchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const since = new Date(Date.now() - data.days * 86_400_000).toISOString();
    const { data: rows, error } = await context.supabase
      .from("fiscal_test_logs")
      .select("created_at, ok, delivery_id, status_code")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(5000);
    if (error) throw new Error(error.message);
    const byDay = new Map<string, { day: string; ok: number; error: number }>();
    const byDelivery = new Map<string, { delivery_id: string; failures: number; last_at: string; last_status: number | null }>();
    for (const r of rows ?? []) {
      const day = String(r.created_at).slice(0, 10);
      const b = byDay.get(day) ?? { day, ok: 0, error: 0 };
      if (r.ok) b.ok += 1; else b.error += 1;
      byDay.set(day, b);
      if (!r.ok && r.delivery_id) {
        const d = byDelivery.get(r.delivery_id) ?? { delivery_id: r.delivery_id, failures: 0, last_at: r.created_at, last_status: r.status_code ?? null };
        d.failures += 1;
        if (r.created_at > d.last_at) { d.last_at = r.created_at; d.last_status = r.status_code ?? null; }
        byDelivery.set(r.delivery_id, d);
      }
    }
    return {
      days: data.days,
      byDayStatus: Array.from(byDay.values()).sort((a, b) => a.day.localeCompare(b.day)),
      topDeliveries: Array.from(byDelivery.values()).sort((a, b) => b.failures - a.failures).slice(0, 10),
      totals: {
        ok: (rows ?? []).filter((r: any) => r.ok).length,
        error: (rows ?? []).filter((r: any) => !r.ok).length,
      },
    };
  });


// Cria um job de sincronização, executa em foreground (workers Cloudflare
// não podem tarefas destacadas após o response), atualizando o registro em
// fiscal_sync_jobs e verificando cancel_requested entre documentos para
// permitir cancelar pela UI.
async function executeSync(
  supabase: any,
  userId: string | null,
  opts: { scheduled?: boolean } = {},
) {
  const started = Date.now();
  const { data: cfg } = await supabase
    .from("fiscal_config").select("*").limit(1).maybeSingle();
  const env: Env = (cfg?.environment as Env) ?? "homologacao";
  const threshold = Number(cfg?.failure_alert_threshold ?? process.env.FISCAL_FAILURE_ALERT_THRESHOLD ?? "0.2");
  const minEvents = Number(cfg?.failure_alert_min_events ?? 5);

  // 1) cria job
  const { data: jobIns, error: jobErr } = await supabase
    .from("fiscal_sync_jobs").insert({
      status: "running",
      scheduled: !!opts.scheduled,
      triggered_by: userId,
      environment: env,
      started_at: new Date().toISOString(),
    }).select("id").single();
  if (jobErr) throw new Error(jobErr.message);
  const jobId: string = jobIns.id;

  // 2) teste de conexão
  const conn = await runTest(env);
  await supabase.from("fiscal_test_logs").insert({
    actor_id: userId, environment: env, endpoint: conn.endpoint + " (sync)",
    status_code: conn.status_code, ok: conn.ok, latency_ms: conn.latency_ms,
    detail: conn.detail.slice(0, 1000), job_id: jobId,
    response_payload: (conn as any).body ?? null,
  });
  if (!conn.ok) {
    await auditFocusFailure(supabase, userId ?? "system",
      "fiscal_sync_connection_failed", env, conn.endpoint, conn.status_code, conn.detail);
    const finished = { status: "failed", finished_at: new Date().toISOString(),
      elapsed_ms: Date.now() - started, detail: `Conexão falhou: ${conn.detail}` };
    await supabase.from("fiscal_sync_jobs").update(finished).eq("id", jobId);
    return { jobId, ok: false, environment: env, elapsedMs: finished.elapsed_ms,
      processed: 0, updated: 0, failed: 0, pending: 0, detail: finished.detail };
  }

  // 3) atualiza pendentes
  const { data: pending } = await supabase
    .from("fiscal_documents").select("id, ref, kind, status")
    .in("status", ["processando", "pendente", "enviado"]).limit(50);
  let updated = 0, failed = 0, canceled = false;
  const totalPending = (pending ?? []).length;
  await supabase.from("fiscal_sync_jobs").update({ pending: totalPending }).eq("id", jobId);

  for (const doc of (pending ?? []) as any[]) {
    // Checa cancelamento antes de cada doc
    const { data: cur } = await supabase.from("fiscal_sync_jobs")
      .select("cancel_requested").eq("id", jobId).maybeSingle();
    if (cur?.cancel_requested) { canceled = true; break; }

    const path = `/v2/${doc.kind ?? "nfe"}/${encodeURIComponent(doc.ref)}`;
    try {
      const r = await focusFetch(env, path);
      const body: any = r.body ?? {};
      const newStatus = body?.status_sefaz === "100" || body?.status === "autorizado"
        ? "autorizado" : (body?.status ?? doc.status);
      await supabase.from("fiscal_documents").update({
        status: newStatus,
        numero: body?.numero ?? undefined,
        serie: body?.serie ?? undefined,
        synced_at: new Date().toISOString(),
      }).eq("id", doc.id);
      if (r.ok) updated += 1;
      else {
        failed += 1;
        await auditFocusFailure(supabase, userId ?? "system",
          "fiscal_sync_doc_failed", env, path, r.status, humanize(r.status, r.body));
        await supabase.from("fiscal_test_logs").insert({
          actor_id: userId, environment: env, endpoint: path + " (doc)",
          status_code: r.status, ok: false, latency_ms: r.latency,
          detail: humanize(r.status, r.body).slice(0, 1000),
          job_id: jobId, delivery_id: doc.ref,
          response_payload: r.body ?? null,
        });
      }
    } catch (e: any) {
      failed += 1;
      await auditFocusFailure(supabase, userId ?? "system",
        "fiscal_sync_doc_error", env, path, null, String(e?.message ?? e));
      await supabase.from("fiscal_test_logs").insert({
        actor_id: userId, environment: env, endpoint: path + " (doc)",
        status_code: null, ok: false, latency_ms: null,
        detail: String(e?.message ?? e).slice(0, 1000),
        job_id: jobId, delivery_id: doc.ref, stack: String(e?.stack ?? "").slice(0, 4000),
      });
    }
    // Progresso incremental
    await supabase.from("fiscal_sync_jobs").update({
      updated, failed, processed: updated + failed,
    }).eq("id", jobId);
  }

  const processed = updated + failed;
  const elapsedMs = Date.now() - started;
  const finalStatus: "done" | "canceled" | "failed" = canceled ? "canceled"
    : (failed > 0 && updated === 0 ? "failed" : "done");
  const detail = canceled
    ? `Cancelado após ${processed}/${totalPending} docs`
    : `Sync ${finalStatus} em ${elapsedMs}ms · ${updated} atualizados · ${failed} falhas`;

  await supabase.from("fiscal_sync_jobs").update({
    status: finalStatus, processed, updated, failed,
    pending: Math.max(0, totalPending - processed),
    elapsed_ms: elapsedMs, detail, finished_at: new Date().toISOString(),
  }).eq("id", jobId);

  if (cfg?.id) {
    await supabase.from("fiscal_config").update({
      last_test_at: new Date().toISOString(),
      last_test_status: canceled ? "canceled" : (failed === 0 ? "ok" : "error"),
      last_test_detail: detail.slice(0, 500),
      ...(opts.scheduled ? { last_scheduled_run_at: new Date().toISOString() } : {}),
    }).eq("id", cfg.id);
  }

  // Slack alerta se taxa acima do threshold configurável e volume mínimo
  if (!canceled && processed >= minEvents && processed > 0 && failed / processed >= threshold) {
    void sendFiscalSlackAlert("Sincronização com alto índice de falhas", {
      Ambiente: env,
      Processados: processed,
      Atualizados: updated,
      Falhas: failed,
      "Taxa": `${((failed / processed) * 100).toFixed(1)}%`,
      "Limite": `${(threshold * 100).toFixed(1)}%`,
      "Mín. eventos": String(minEvents),
      "Job": jobId,
    });
  }

  return { jobId, ok: !canceled && failed === 0, environment: env, elapsedMs,
    processed, updated, failed, pending: Math.max(0, totalPending - processed), detail };
}

export const runFiscalSyncNow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    return executeSync(context.supabase, context.userId);
  });

export const cancelFiscalSyncJob = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ jobId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: job } = await context.supabase.from("fiscal_sync_jobs")
      .select("status").eq("id", data.jobId).maybeSingle();
    if (!job) throw new Error("Job não encontrado");
    if (job.status !== "running" && job.status !== "queued") {
      return { ok: true, alreadyDone: true };
    }
    await context.supabase.from("fiscal_sync_jobs")
      .update({ cancel_requested: true }).eq("id", data.jobId);
    await context.supabase.from("admin_sensitive_audit").insert({
      actor_id: context.userId, action: "fiscal_sync_cancel_requested",
      route: "/admin/fiscal-sefaz", target: "fiscal_sync_jobs",
      details: `job=${data.jobId}`, payload: { job_id: data.jobId } as any,
    });
    return { ok: true };
  });

export const listFiscalSyncJobs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    page: z.number().int().min(1).default(1),
    pageSize: z.number().int().min(1).max(100).default(20),
    status: z.string().optional(),
  }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase.from("fiscal_sync_jobs")
      .select("*", { count: "exact" })
      .order("created_at", { ascending: false }).range(from, to);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return {
      items: rows ?? [], total: count ?? 0, page: data.page, pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
    };
  });

export const getFiscalTestLog = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ id: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("fiscal_test_logs").select("*").eq("id", data.id).maybeSingle();
    if (error) throw new Error(error.message);
    return row;
  });

// Configuração de alertas (threshold + mínimo de eventos + teste manual)
export const saveFiscalAlertSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    threshold: z.number().min(0).max(1),
    minEvents: z.number().int().min(1).max(1000),
  }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: existing } = await context.supabase.from("fiscal_config")
      .select("id").limit(1).maybeSingle();
    const patch = {
      failure_alert_threshold: data.threshold,
      failure_alert_min_events: data.minEvents,
      updated_by: context.userId,
    };
    if (existing?.id) {
      const { error } = await context.supabase.from("fiscal_config").update(patch).eq("id", existing.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await context.supabase.from("fiscal_config").insert(patch);
      if (error) throw new Error(error.message);
    }
    await context.supabase.from("admin_sensitive_audit").insert({
      actor_id: context.userId, action: "fiscal_alert_settings_updated",
      route: "/admin/fiscal-sefaz", target: "fiscal_config",
      details: `threshold=${data.threshold} minEvents=${data.minEvents}`,
      payload: patch as any,
    });
    return { ok: true };
  });

export const testFiscalAlert = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const url = process.env.FISCAL_ALERTS_SLACK_WEBHOOK_URL ?? process.env.SECURITY_SLACK_WEBHOOK_URL;
    if (!url) return { ok: false, detail: "Nenhum webhook Slack configurado (FISCAL_ALERTS_SLACK_WEBHOOK_URL ou SECURITY_SLACK_WEBHOOK_URL)." };
    await sendFiscalSlackAlert("Teste manual de alerta (admin)", {
      Origem: "/admin/fiscal-sefaz",
      Ator: context.userId,
      Timestamp: new Date().toISOString(),
    });
    return { ok: true, detail: "Alerta de teste enviado ao Slack." };
  });

// Feature flag: bloqueia emissão de NF até o admin liberar.
export const getNfFeatureFlag = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data } = await context.supabase.from("fiscal_config")
      .select("nf_feature_enabled").limit(1).maybeSingle();
    return { enabled: Boolean(data?.nf_feature_enabled) };
  });

export const setNfFeatureFlag = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ enabled: z.boolean() }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: existing } = await context.supabase.from("fiscal_config")
      .select("id").limit(1).maybeSingle();
    const patch = { nf_feature_enabled: data.enabled, updated_by: context.userId };
    if (existing?.id) {
      const { error } = await context.supabase.from("fiscal_config").update(patch).eq("id", existing.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await context.supabase.from("fiscal_config").insert(patch);
      if (error) throw new Error(error.message);
    }
    await context.supabase.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: data.enabled ? "fiscal_nf_feature_enabled" : "fiscal_nf_feature_disabled",
      route: "/admin/fiscal-sefaz", target: "fiscal_config",
      details: `enabled=${data.enabled}`, payload: patch as any,
    });
    return { ok: true };
  });

// Agendamento (habilitação, intervalo em horas, próximo run calculado)
export const saveFiscalSchedule = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    enabled: z.boolean(),
    intervalHours: z.number().int().min(1).max(168),
  }).parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const nextRun = data.enabled
      ? new Date(Date.now() + data.intervalHours * 3600_000).toISOString()
      : null;
    const patch = {
      schedule_enabled: data.enabled,
      schedule_interval_hours: data.intervalHours,
      next_run_at: nextRun,
      updated_by: context.userId,
    };
    const { data: existing } = await context.supabase.from("fiscal_config")
      .select("id").limit(1).maybeSingle();
    if (existing?.id) {
      const { error } = await context.supabase.from("fiscal_config").update(patch).eq("id", existing.id);
      if (error) throw new Error(error.message);
    } else {
      const { error } = await context.supabase.from("fiscal_config").insert(patch);
      if (error) throw new Error(error.message);
    }
    await context.supabase.from("admin_sensitive_audit").insert({
      actor_id: context.userId, action: "fiscal_schedule_updated",
      route: "/admin/fiscal-sefaz", target: "fiscal_config",
      details: `enabled=${data.enabled} interval=${data.intervalHours}h`,
      payload: patch as any,
    });
    return { ok: true, nextRunAt: nextRun };
  });

// Chamado pelo cron hook (`/api/public/hooks/fiscal-sync`) via service role.
export async function runScheduledFiscalSync(supabaseAdmin: any) {
  const { data: cfg } = await supabaseAdmin
    .from("fiscal_config").select("*").limit(1).maybeSingle();
  if (!cfg?.schedule_enabled) return { skipped: "schedule_disabled" as const };
  if (cfg.next_run_at && new Date(cfg.next_run_at).getTime() > Date.now()) {
    return { skipped: "not_due" as const, nextRunAt: cfg.next_run_at };
  }
  const result = await executeSync(supabaseAdmin, null, { scheduled: true });
  const nextRun = new Date(Date.now() + (cfg.schedule_interval_hours ?? 24) * 3600_000).toISOString();
  await supabaseAdmin.from("fiscal_config").update({ next_run_at: nextRun }).eq("id", cfg.id);
  return { ...result, nextRunAt: nextRun };
}



export const listFiscalDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    limit: z.number().int().min(1).max(200).default(50),
    status: z.string().optional(),
  }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase.from("fiscal_documents").select("*")
      .order("created_at", { ascending: false }).limit(data.limit);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) {
      await auditFocusFailure(context.supabase, context.userId,
        "fiscal_documents_list_failed", "homologacao", "/fiscal_documents",
        null, error.message);
      throw new Error(error.message);
    }
    return rows ?? [];
  });

export const getFiscalSyncStatus = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { count: total } = await context.supabase
      .from("fiscal_documents").select("id", { count: "exact", head: true });
    const { count: errored } = await context.supabase
      .from("fiscal_documents").select("id", { count: "exact", head: true })
      .in("status", ["erro", "erro_autorizacao", "rejeitado"]);
    const { data: last } = await context.supabase
      .from("fiscal_documents").select("synced_at, created_at, status")
      .order("created_at", { ascending: false }).limit(1).maybeSingle();
    const { data: cfg } = await context.supabase
      .from("fiscal_config").select("last_test_at, last_test_status, environment").limit(1).maybeSingle();
    const { data: byKind } = await context.supabase
      .from("fiscal_documents").select("kind, status");
    const perType: Record<string, { total: number; errors: number }> = {};
    for (const row of (byKind ?? []) as any[]) {
      const k = row.kind ?? "outro";
      perType[k] ??= { total: 0, errors: 0 };
      perType[k].total += 1;
      if (["erro", "erro_autorizacao", "rejeitado"].includes(row.status)) perType[k].errors += 1;
    }
    return {
      total: total ?? 0, errored: errored ?? 0,
      lastSyncAt: (last as any)?.synced_at ?? last?.created_at ?? null,
      lastStatus: last?.status ?? null,
      lastTestAt: cfg?.last_test_at ?? null,
      lastTestStatus: cfg?.last_test_status ?? null,
      environment: cfg?.environment ?? "homologacao",
      perType,
    };
  });

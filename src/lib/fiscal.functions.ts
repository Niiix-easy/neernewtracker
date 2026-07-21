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

export const listFiscalTestLogs = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ limit: z.number().int().min(1).max(100).default(20) }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: rows, error } = await context.supabase
      .from("fiscal_test_logs").select("*")
      .order("created_at", { ascending: false }).limit(data.limit);
    if (error) throw new Error(error.message);
    return rows ?? [];
  });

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

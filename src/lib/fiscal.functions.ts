/**
 * Integração fiscal (Focus NFe).
 *
 * O token da API (FOCUS_NFE_TOKEN) fica em secrets — usado como usuário
 * do HTTP Basic Auth conforme docs oficiais. O certificado A1 é enviado
 * pelo painel do próprio Focus NFe (eles hospedam o PKCS#12); aqui só
 * registramos o status (`certificate_uploaded`, validade) e o resultado
 * dos testes de conexão para o admin.
 *
 * Endpoints usados:
 * - GET  /v2/empresas       → lista empresas cadastradas (health-check)
 * - POST /v2/nfe            → emite NF-e
 * - GET  /v2/nfe/{ref}      → consulta status
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";

const BASES = {
  homologacao: "https://homologacao.focusnfe.com.br",
  producao: "https://api.focusnfe.com.br",
} as const;

function auth(token: string): string {
  // Focus NFe usa Basic Auth com o token como usuário e senha vazia
  const b64 = btoa(`${token}:`);
  return `Basic ${b64}`;
}

async function focusFetch(
  environment: "homologacao" | "producao",
  path: string,
  init: RequestInit = {},
) {
  const token = process.env.FOCUS_NFE_TOKEN;
  if (!token) throw new Error("FOCUS_NFE_TOKEN não configurado. Adicione o token nos secrets.");
  const url = `${BASES[environment]}${path}`;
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
  return { ok: res.ok, status: res.status, body };
}

export const getFiscalConfig = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data } = await context.supabase
      .from("fiscal_config")
      .select("*")
      .order("created_at", { ascending: true })
      .limit(1)
      .maybeSingle();
    return {
      config: data ?? null,
      hasToken: Boolean(process.env.FOCUS_NFE_TOKEN),
    };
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
      const { error } = await context.supabase
        .from("fiscal_config").update(row).eq("id", existing.id);
      if (error) throw new Error(error.message);
      return { id: existing.id };
    }
    const { data: ins, error } = await context.supabase
      .from("fiscal_config").insert(row).select("id").single();
    if (error) throw new Error(error.message);
    return { id: ins.id };
  });

export const testFiscalConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: cfg } = await context.supabase
      .from("fiscal_config").select("*").limit(1).maybeSingle();
    const env = (cfg?.environment as "homologacao" | "producao") ?? "homologacao";
    const started = Date.now();
    let status = "error";
    let detail = "";
    try {
      const r = await focusFetch(env, "/v2/empresas");
      status = r.ok ? "ok" : "error";
      detail = r.ok
        ? `Conectado em ${Date.now() - started}ms · ${env}`
        : `HTTP ${r.status} · ${typeof r.body === "string" ? r.body.slice(0, 200) : JSON.stringify(r.body).slice(0, 200)}`;
    } catch (e: any) {
      status = "error";
      detail = String(e?.message ?? e);
    }
    if (cfg?.id) {
      await context.supabase.from("fiscal_config").update({
        last_test_at: new Date().toISOString(),
        last_test_status: status,
        last_test_detail: detail,
      }).eq("id", cfg.id);
    }
    // Auditoria best-effort
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        actor_id: context.userId,
        action: "fiscal_test_connection",
        route: "/admin/fiscal-sefaz",
        target: cfg?.id ?? "fiscal_config",
        details: `status=${status} env=${env}`,
        payload: { status, environment: env, detail: detail.slice(0, 400) } as any,
      });
    } catch { /* ignore */ }
    return { status, detail, environment: env };
  });

export const listFiscalDocuments = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({
    limit: z.number().int().min(1).max(200).default(50),
    status: z.string().optional(),
  }).parse(d ?? {}))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    let q = context.supabase
      .from("fiscal_documents")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.status) q = q.eq("status", data.status);
    const { data: rows, error } = await q;
    if (error) throw new Error(error.message);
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
    return {
      total: total ?? 0,
      errored: errored ?? 0,
      lastSyncAt: last?.synced_at ?? last?.created_at ?? null,
      lastStatus: last?.status ?? null,
      lastTestAt: cfg?.last_test_at ?? null,
      lastTestStatus: cfg?.last_test_status ?? null,
      environment: cfg?.environment ?? "homologacao",
    };
  });

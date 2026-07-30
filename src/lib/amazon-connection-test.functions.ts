/**
 * MÓDULO INDEPENDENTE — Server function do "Testar conexão" da Amazon.
 *
 * Executa, na conexão salva do próprio usuário, a bateria de verificações:
 * campos obrigatórios → LWA → permissão de Pedidos → permissão de Estoque →
 * marketplace/região. Não retorna nem registra segredos.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";
import {
  amazonAccessToken,
  amazonEndpoint,
  AMAZON_MARKETPLACES,
  missingAmazonFields,
} from "@/lib/marketplaces/amazon";
import {
  AMAZON_CHECK_LABELS,
  buildAmazonReport,
  explainAmazonError,
  type AmazonCheck,
  type AmazonTestReport,
} from "@/lib/amazon-connection-test";

/* eslint-disable @typescript-eslint/no-explicit-any */

async function probe(
  token: string,
  credentials: Record<string, string>,
  path: string,
  params: Record<string, string>,
): Promise<{ status: "ok" | "warn" | "fail"; detail: string; durationMs: number }> {
  const started = Date.now();
  try {
    const url = new URL(path, amazonEndpoint(credentials.region));
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    const res = await fetch(url.toString(), {
      headers: { "x-amz-access-token": token, accept: "application/json" },
    });
    const durationMs = Date.now() - started;
    if (res.ok) return { status: "ok", detail: "Acesso concedido pela SP-API.", durationMs };
    let msg = `HTTP ${res.status}`;
    try {
      const json: any = await res.json();
      msg = json?.errors?.[0]?.message ?? msg;
    } catch {
      /* resposta sem JSON */
    }
    // 403/401 é permissão faltando; outros códigos são atenção, não bloqueio.
    const status = res.status === 401 || res.status === 403 ? "fail" : "warn";
    return { status, detail: explainAmazonError(`${res.status} ${msg}`), durationMs };
  } catch (e) {
    return {
      status: "warn",
      detail: explainAmazonError(e instanceof Error ? e.message : String(e)),
      durationMs: Date.now() - started,
    };
  }
}

export const testAmazonConnection = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => z.object({ connectionId: z.string().uuid() }).parse(d))
  .handler(async ({ data, context }): Promise<AmazonTestReport> => {
    const startedAt = new Date().toISOString();
    const t0 = Date.now();
    const sb = context.supabase as any;

    const { data: conn, error } = await sb
      .from("marketplace_connections")
      .select("id, platform, account_label, credentials")
      .eq("id", data.connectionId)
      .eq("user_id", context.userId)
      .single();

    if (error || !conn) {
      return buildAmazonReport(
        [
          {
            id: "credentials",
            label: AMAZON_CHECK_LABELS.credentials,
            status: "fail",
            detail: "Conexão não encontrada para este usuário.",
          },
        ],
        { account: null, startedAt, durationMs: Date.now() - t0 },
      );
    }

    if (conn.platform !== "amazon") {
      return buildAmazonReport(
        [
          {
            id: "credentials",
            label: AMAZON_CHECK_LABELS.credentials,
            status: "fail",
            detail: "Esta conexão não é da Amazon (SP-API).",
          },
        ],
        { account: conn.account_label ?? null, startedAt, durationMs: Date.now() - t0 },
      );
    }

    const credentials = (conn.credentials ?? {}) as Record<string, string>;
    const checks: AmazonCheck[] = [];

    // 1) Campos obrigatórios
    const missing = missingAmazonFields(credentials);
    checks.push({
      id: "credentials",
      label: AMAZON_CHECK_LABELS.credentials,
      status: missing.length ? "fail" : "ok",
      detail: missing.length ? `Campos ausentes: ${missing.join(", ")}` : "Todos os campos obrigatórios preenchidos.",
    });

    if (missing.length) {
      for (const id of ["lwa", "orders_scope", "inventory_scope", "marketplace"] as const) {
        checks.push({ id, label: AMAZON_CHECK_LABELS[id], status: "skipped", detail: "Não testado: credenciais incompletas." });
      }
      const report = buildAmazonReport(checks, {
        account: conn.account_label ?? null,
        startedAt,
        durationMs: Date.now() - t0,
      });
      await persistResult(sb, context.userId, conn, report);
      return report;
    }

    // 2) LWA
    const lwaStart = Date.now();
    const { token, error: lwaError } = await amazonAccessToken(credentials);
    checks.push({
      id: "lwa",
      label: AMAZON_CHECK_LABELS.lwa,
      status: token ? "ok" : "fail",
      detail: token ? "Access token obtido com sucesso." : explainAmazonError(lwaError),
      durationMs: Date.now() - lwaStart,
    });

    if (!token) {
      for (const id of ["orders_scope", "inventory_scope", "marketplace"] as const) {
        checks.push({ id, label: AMAZON_CHECK_LABELS[id], status: "skipped", detail: "Não testado: LWA falhou." });
      }
      const report = buildAmazonReport(checks, {
        account: conn.account_label ?? null,
        startedAt,
        durationMs: Date.now() - t0,
      });
      await persistResult(sb, context.userId, conn, report);
      return report;
    }

    // 3) Permissão de Pedidos
    const orders = await probe(token, credentials, "/orders/v0/orders", {
      MarketplaceIds: credentials.marketplace_id ?? "",
      CreatedAfter: new Date(Date.now() - 86_400_000).toISOString(),
    });
    checks.push({ id: "orders_scope", label: AMAZON_CHECK_LABELS.orders_scope, ...orders });

    // 4) Permissão de Estoque
    const inv = await probe(token, credentials, "/fba/inventory/v1/summaries", {
      granularityType: "Marketplace",
      granularityId: credentials.marketplace_id ?? "",
      marketplaceIds: credentials.marketplace_id ?? "",
      details: "false",
    });
    checks.push({ id: "inventory_scope", label: AMAZON_CHECK_LABELS.inventory_scope, ...inv });

    // 5) Marketplace/região
    const known = AMAZON_MARKETPLACES.find((m) => m.id === credentials.marketplace_id);
    const region = (credentials.region ?? "na").toLowerCase();
    const regionMismatch = known && known.region !== region;
    checks.push({
      id: "marketplace",
      label: AMAZON_CHECK_LABELS.marketplace,
      status: !known ? "warn" : regionMismatch ? "warn" : "ok",
      detail: !known
        ? `Marketplace ID "${credentials.marketplace_id}" não está na lista conhecida — confirme no Seller Central.`
        : regionMismatch
          ? `${known.label} normalmente usa a região "${known.region}", mas está configurada como "${region}".`
          : `${known.label} · região ${region} · ${amazonEndpoint(region)}`,
    });

    const report = buildAmazonReport(checks, {
      account: conn.account_label ?? null,
      startedAt,
      durationMs: Date.now() - t0,
    });
    await persistResult(sb, context.userId, conn, report);
    return report;
  });

/**
 * Atualiza o status da conexão, grava o histórico do teste na conta
 * (etapas, timestamps, erro traduzido e duração — sem credenciais nem
 * fragmentos de token) e registra a auditoria administrativa.
 */
async function persistResult(sb: any, userId: string, conn: any, report: AmazonTestReport): Promise<void> {
  const { buildTestHistoryRow } = await import("@/lib/marketplace-connection-tests");
  try {
    await sb
      .from("marketplace_connections")
      .update({
        status: report.ok ? "connected" : "error",
        error_message: report.ok ? null : report.summary,
      })
      .eq("id", conn.id)
      .eq("user_id", userId);

    await sb.from("marketplace_connection_tests").insert(
      buildTestHistoryRow({
        connectionId: conn.id,
        userId,
        platform: conn.platform ?? "amazon",
        accountLabel: conn.account_label ?? null,
        report,
      }),
    );

    await sb.from("admin_sensitive_audit").insert({
      action: "amazon_connection_test",
      actor_id: userId,
      route: "/marketplaces",
      target: `marketplace_connections:${conn.id}`,
      details: report.summary,
      payload: {
        connection_id: conn.id,
        account_label: conn.account_label,
        ok: report.ok,
        duration_ms: report.durationMs,
        checks: report.checks.map((c) => ({ id: c.id, status: c.status })),
      },
    });
  } catch {
    // Auditoria/histórico nunca devem derrubar o teste de conexão.
  }
}


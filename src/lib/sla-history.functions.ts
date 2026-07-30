/**
 * MÓDULO INDEPENDENTE — Server functions do histórico de ack/resolução de SLA.
 * Somente leitura sobre `rollup_sla_alerts`; exige permissão de Admin.
 * Inclui paginação e ordenação no servidor para períodos grandes.
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertPermission } from "@/lib/admin-check";
import { z } from "zod";
import type { SlaAlertRow } from "@/lib/sla-alerts";
import {
  isoBounds,
  orderColumns,
  rangeFor,
  searchPattern,
  SORT_KEYS,
  totalPages,
  type SortKey,
} from "@/lib/sla-history-query";

/* eslint-disable @typescript-eslint/no-explicit-any */

const AUDIT_COLUMNS =
  "ack_actor_email,ack_ip,ack_user_agent,ack_timezone,ack_tz_offset_minutes,ack_source,resolve_actor_email,resolve_ip,resolve_user_agent,resolve_timezone,resolve_tz_offset_minutes,resolve_source";

const COLUMNS =
  "id,profile_id,profile_name,rollup_kind,trigger,condition,severity,observed_delay_hours,observed_failure_rate_pct,threshold_delay_hours,threshold_failure_rate_pct,window_days,scope_source,scope_campaign,acknowledged,acknowledged_at,acknowledged_by,ack_note,resolved,resolved_at,resolved_by,resolution_note,created_at," +
  AUDIT_COLUMNS;

export const listSlaAlertHistory = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) =>
    z.object({ limit: z.number().int().min(1).max(1000).default(500) }).parse(d ?? {}),
  )
  .handler(async ({ data, context }): Promise<{ rows: SlaAlertRow[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const { data: rows, error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .select(COLUMNS)
      .or("acknowledged.eq.true,resolved.eq.true")
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as SlaAlertRow[], error: null };
  });

const PageInput = z.object({
  page: z.number().int().min(1).max(100_000).default(1),
  pageSize: z.number().int().min(10).max(200).default(50),
  sortKey: z.enum(SORT_KEYS as unknown as [SortKey, ...SortKey[]]).default("handled_at"),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  state: z.enum(["all", "acknowledged", "resolved"]).default("all"),
  severity: z.enum(["all", "warning", "critical"]).default("all"),
  profile: z.string().max(120).default(""),
  search: z.string().max(200).default(""),
  from: z.string().max(10).default(""),
  to: z.string().max(10).default(""),
});

export type SlaHistoryPage = {
  rows: SlaAlertRow[];
  total: number;
  page: number;
  pageSize: number;
  pages: number;
  error: string | null;
};

/** Página do histórico com filtros, ordenação estável e total exato. */
export const listSlaAlertHistoryPage = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => PageInput.parse(d ?? {}))
  .handler(async ({ data, context }): Promise<SlaHistoryPage> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const sb = context.supabase as any;

    let q = sb.from("rollup_sla_alerts").select(COLUMNS, { count: "exact" });

    // Apenas alertas tratados.
    if (data.state === "resolved") q = q.eq("resolved", true);
    else if (data.state === "acknowledged") q = q.eq("acknowledged", true).eq("resolved", false);
    else q = q.or("acknowledged.eq.true,resolved.eq.true");

    if (data.severity !== "all") q = q.eq("severity", data.severity);
    if (data.profile) q = q.eq("profile_name", data.profile);

    const { fromIso, toIso } = isoBounds(data.from, data.to);
    // O recorte de período usa o momento do tratamento (resolvido ou reconhecido).
    if (fromIso) q = q.or(`resolved_at.gte.${fromIso},acknowledged_at.gte.${fromIso}`);
    if (toIso) q = q.or(`resolved_at.lte.${toIso},acknowledged_at.lte.${toIso}`);

    const pattern = searchPattern(data.search);
    if (pattern) {
      q = q.or(
        [
          `profile_name.ilike.${pattern}`,
          `condition.ilike.${pattern}`,
          `ack_note.ilike.${pattern}`,
          `resolution_note.ilike.${pattern}`,
          `ack_actor_email.ilike.${pattern}`,
          `resolve_actor_email.ilike.${pattern}`,
        ].join(","),
      );
    }

    const ascending = data.sortDir === "asc";
    for (const col of orderColumns(data.sortKey)) {
      q = q.order(col, { ascending, nullsFirst: false });
    }

    const { from, to } = rangeFor(data.page, data.pageSize);
    const { data: rows, count, error } = await q.range(from, to);
    if (error)
      return { rows: [], total: 0, page: data.page, pageSize: data.pageSize, pages: 1, error: error.message };

    const total = count ?? 0;
    return {
      rows: (rows ?? []) as SlaAlertRow[],
      total,
      page: data.page,
      pageSize: data.pageSize,
      pages: totalPages(total, data.pageSize),
      error: null,
    };
  });

/** Nomes de perfis disponíveis para o filtro, sem trazer todas as linhas. */
export const listSlaHistoryProfiles = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<{ profiles: string[]; error: string | null }> => {
    await assertPermission(context.supabase as any, context.userId, "admin.view");
    const { data, error } = await (context.supabase as any)
      .from("rollup_sla_alerts")
      .select("profile_name")
      .or("acknowledged.eq.true,resolved.eq.true")
      .limit(5000);
    if (error) return { profiles: [], error: error.message };
    const names = [...new Set(((data ?? []) as Array<{ profile_name: string }>).map((r) => r.profile_name))].sort();
    return { profiles: names, error: null };
  });

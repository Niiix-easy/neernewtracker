/**
 * Server function que lista as tentativas de deep-link fiscal rejeitadas
 * (`action = 'deep_link_rejected'`) da tabela `admin_sensitive_audit`.
 * Restrito a admins via RLS.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const QuerySchema = z.object({
  page: z.number().int().min(1).default(1),
  pageSize: z.number().int().min(1).max(200).default(25),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  deliveryId: z.string().trim().max(200).optional(),
  onlyAggregated: z.boolean().optional(),
});

export type FiscalDeepLinkRejectedRow = {
  id: string;
  created_at: string;
  route: string | null;
  target: string | null;
  actor_id: string | null;
  actor_email: string | null;
  details: string | null;
};

export const listFiscalDeepLinksRejected = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => QuerySchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const from = (data.page - 1) * data.pageSize;
    const to = from + data.pageSize - 1;
    let q = context.supabase
      .from("admin_sensitive_audit")
      .select("id, created_at, route, target, actor_id, actor_email, details", { count: "exact" })
      .eq("action", "deep_link_rejected")
      .order("created_at", { ascending: false })
      .range(from, to);
    if (data.from) q = q.gte("created_at", data.from);
    if (data.to) q = q.lte("created_at", data.to);
    if (data.deliveryId) {
      const s = data.deliveryId.replace(/[%_]/g, "\\$&");
      // details é um JSON string; o `received.deliveryId` aparece
      // como texto — busca por substring cobre a maioria dos casos.
      q = q.ilike("details", `%${s}%`);
    }
    if (data.onlyAggregated) q = q.ilike("details", '%"aggregated":true%');
    const { data: rows, error, count } = await q;
    if (error) throw new Error(error.message);
    return {
      items: (rows ?? []) as FiscalDeepLinkRejectedRow[],
      total: count ?? 0,
      page: data.page,
      pageSize: data.pageSize,
      totalPages: Math.max(1, Math.ceil((count ?? 0) / data.pageSize)),
    };
  });

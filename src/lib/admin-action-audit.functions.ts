/**
 * MÓDULO INDEPENDENTE — leitura autorizada da auditoria de ações do Admin.
 * Filtros validados com Zod; leitura sempre sob checagem de admin no servidor
 * (`has_role`) e com o cliente Supabase do usuário (RLS aplicada).
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import {
  AUDIT_MODULES,
  filterAdminAudit,
  unifyAdminAudit,
  type AdminAuditFilters,
} from "@/lib/admin-action-audit";

type Ctx = { supabase: any; userId: string };

export const AdminAuditQuerySchema = z.object({
  userId: z.string().uuid().nullable().default(null),
  module: z.enum(AUDIT_MODULES).nullable().default(null),
  from: z.string().datetime({ offset: true }).nullable().default(null),
  to: z.string().datetime({ offset: true }).nullable().default(null),
  limit: z.number().int().min(1).max(2000).default(500),
});

export const listAdminActionAudit = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => AdminAuditQuerySchema.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const ctx = context as unknown as Ctx;
    await assertAdmin(ctx.supabase, ctx.userId);

    const from = data.from ?? new Date(Date.now() - 30 * 86_400_000).toISOString();
    const to = data.to ?? new Date().toISOString();

    const range = (q: any, col = "created_at") =>
      q.gte(col, from).lte(col, to).order(col, { ascending: false }).limit(data.limit);

    const [cancels, resumes, sensitive] = await Promise.all([
      range(
        ctx.supabase
          .from("trail_export_downloads")
          .select(
            "id, actor_user_id, actor_email, correlation_id, status, rows_returned, filters, created_at",
          )
          .eq("status", "canceled"),
      ),
      range(
        ctx.supabase
          .from("export_resume_audit")
          .select(
            "id, user_id, actor_email, export_key, correlation_ids, reason, resumed_rows, rows_added, created_at",
          ),
      ),
      range(
        ctx.supabase
          .from("admin_sensitive_audit")
          .select("id, action, actor_id, actor_email, route, target, details, payload, created_at"),
      ),
    ]);

    for (const r of [cancels, resumes, sensitive]) {
      if (r.error) throw new Error(r.error.message);
    }

    const filters: AdminAuditFilters = {
      userId: data.userId,
      module: data.module,
      from,
      to,
    };

    const entries = filterAdminAudit(
      unifyAdminAudit({
        cancels: cancels.data ?? [],
        resumes: resumes.data ?? [],
        sensitive: sensitive.data ?? [],
      }),
      filters,
    ).slice(0, data.limit);

    return { filters, entries };
  });

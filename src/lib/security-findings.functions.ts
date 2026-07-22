import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const upsertSchema = z.object({
  scanner_name: z.string().min(1),
  internal_id: z.string().min(1),
  finding_name: z.string().optional(),
  severity: z.enum(["info", "warn", "error", "critical"]).default("warn"),
  status: z.enum(["open", "fixed", "ignored"]),
  rationale: z.string().optional(),
  evidence_url: z.string().url().optional().or(z.literal("")),
  commit_sha: z.string().optional(),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

export const listSecurityFindings = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("security_findings_log")
      .select("*")
      .order("handled_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);
    return { rows: data ?? [] };
  });

export const recordSecurityFinding = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => upsertSchema.parse(data))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const payload = {
      ...data,
      evidence_url: data.evidence_url || null,
      handled_by: context.userId,
      handled_at: new Date().toISOString(),
    };
    const { data: row, error } = await context.supabase
      .from("security_findings_log")
      .insert(payload)
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { row };
  });

/**
 * Compara o "estado atual" das descobertas (mais recente por internal_id)
 * com o "estado anterior" (segunda mais recente por internal_id), destacando:
 *  - added:   internal_ids presentes só no atual (novas descobertas)
 *  - removed: internal_ids presentes só no anterior (descobertas que sumiram)
 *  - changed: internal_ids em ambos com mudança de status, severity ou rationale
 *  - unchanged: iguais nas duas execuções (contagem apenas)
 * Inclui itens ignorados normalmente.
 */
export const getSecurityFindingsDiff = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("security_findings_log")
      .select("*")
      .order("handled_at", { ascending: false })
      .limit(2000);
    if (error) throw new Error(error.message);

    const rows = (data ?? []) as any[];
    const current = new Map<string, any>();
    const previous = new Map<string, any>();
    for (const r of rows) {
      const key = `${r.scanner_name}:${r.internal_id}`;
      if (!current.has(key)) {
        current.set(key, r);
      } else if (!previous.has(key)) {
        previous.set(key, r);
      }
    }

    const added: any[] = [];
    const removed: any[] = [];
    const changed: Array<{ current: any; previous: any; fields: string[] }> = [];
    let unchanged = 0;

    for (const [key, cur] of current.entries()) {
      const prev = previous.get(key);
      if (!prev) {
        added.push(cur);
        continue;
      }
      const fields: string[] = [];
      if (cur.status !== prev.status) fields.push("status");
      if (cur.severity !== prev.severity) fields.push("severity");
      if ((cur.rationale ?? "") !== (prev.rationale ?? "")) fields.push("rationale");
      if (fields.length > 0) changed.push({ current: cur, previous: prev, fields });
      else unchanged++;
    }
    for (const [key, prev] of previous.entries()) {
      if (!current.has(key)) removed.push(prev);
    }

    return {
      added,
      removed,
      changed,
      unchanged,
      total_current: current.size,
      total_previous: previous.size,
    };
  });


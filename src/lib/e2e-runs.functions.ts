import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const upsertRun = z.object({
  suite: z.string().min(1),
  module: z.string().min(1),
  status: z.enum(["pending", "running", "passed", "failed", "skipped"]),
  duration_ms: z.number().int().nonnegative().optional(),
  logs: z.string().optional(),
  screenshot_url: z.string().url().optional().or(z.literal("")),
  har_url: z.string().url().optional().or(z.literal("")),
  video_url: z.string().url().optional().or(z.literal("")),
  error_message: z.string().optional(),
});

async function assertAdmin(supabase: any, userId: string) {
  const { data, error } = await supabase.rpc("has_role", {
    _user_id: userId,
    _role: "admin",
  });
  if (error) throw new Error("role_check_failed");
  if (!data) throw new Error("forbidden");
}

export const listE2ERuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("e2e_test_runs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return { rows: data ?? [] };
  });

export const recordE2ERun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => upsertRun.parse(data))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data: row, error } = await context.supabase
      .from("e2e_test_runs")
      .insert({
        ...data,
        screenshot_url: data.screenshot_url || null,
        har_url: data.har_url || null,
        video_url: data.video_url || null,
        recorded_by: context.userId,
      })
      .select()
      .single();
    if (error) throw new Error(error.message);
    return { row };
  });

/**
 * Enfileira uma nova execução (status="pending") para cada módulo cuja
 * última run terminou em "failed". Reaproveita as mesmas seeds
 * (nenhuma alteração em seed é feita) e registra tudo em novas linhas de
 * `e2e_test_runs` com suite marcada como `rerun:<módulo>` para que o
 * runner externo (CI / Playwright) escolha os módulos alvo via
 * `--grep` ou simplesmente identifique o batch pendente.
 *
 * Retorna a lista de módulos enfileirados. Se nenhum módulo estiver em
 * falha na última run, retorna `modules: []`.
 */
export const rerunFailedModules = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);

    // Última linha por módulo.
    const { data: rows, error } = await context.supabase
      .from("e2e_test_runs")
      .select("id, module, status, created_at, suite")
      .order("created_at", { ascending: false })
      .limit(500);
    if (error) throw new Error(error.message);

    const latestByModule = new Map<string, any>();
    for (const r of rows ?? []) {
      if (!latestByModule.has(r.module)) latestByModule.set(r.module, r);
    }
    const failedModules = Array.from(latestByModule.values())
      .filter((r) => r.status === "failed")
      .map((r) => r.module as string);

    if (failedModules.length === 0) {
      return { modules: [], batch_id: null as string | null };
    }

    const batchId = `rerun-${Date.now()}`;
    const inserts = failedModules.map((mod) => ({
      module: mod,
      suite: `rerun:${mod}`,
      status: "pending" as const,
      logs: `Reexecução enfileirada em batch ${batchId} reaproveitando seeds existentes (selo e2e-seed).`,
      recorded_by: context.userId,
    }));
    const { error: insErr } = await context.supabase
      .from("e2e_test_runs")
      .insert(inserts);
    if (insErr) throw new Error(insErr.message);

    // Audit trail — quem executou a reexecução, com quais módulos e batch.
    try {
      await context.supabase.from("admin_sensitive_audit").insert({
        action: "e2e_rerun",
        actor_id: context.userId,
        actor_email: (context.claims as any)?.email ?? null,
        route: "/admin/e2e-runs",
        target: batchId,
        details: `Reexecução dos módulos: ${failedModules.join(", ")}. Seeds: e2e-seed.`,
        payload: {
          batch_id: batchId,
          modules: failedModules,
          seed: "e2e-seed",
        },
      });
    } catch {
      /* audit best-effort */
    }

    return { modules: failedModules, batch_id: batchId };
  });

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

    // Proteção extra contra exposição de PII no rationale/evidence
    const cleanRationale = data.rationale?.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, "[EMAIL_REDACTED]");

    const payload = {
      ...data,
      rationale: cleanRationale,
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

/**
 * Diff no instante de uma execução específica (cron security-rescan ou
 * smoke E2E) — inclui checksum determinístico para auditoria.
 */
async function sha256Hex(text: string): Promise<string> {
  const buf = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", buf);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

const DiffRunInput = z.object({
  runId: z.string().uuid().optional(),
  at: z.string().datetime().optional(),
  includeIgnored: z.boolean().default(true),
});

export const getSecurityFindingsDiffForRun = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => DiffRunInput.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);

    let cutoff: string | null = data.at ?? null;
    let runInfo: { id: string; suite: string; module: string; status: string; created_at: string } | null = null;
    if (data.runId) {
      const { data: run, error: runErr } = await context.supabase
        .from("e2e_test_runs")
        .select("id, suite, module, status, created_at")
        .eq("id", data.runId)
        .maybeSingle();
      if (runErr) throw new Error(runErr.message);
      if (!run) throw new Error("run_not_found");
      runInfo = run as { id: string; suite: string; module: string; status: string; created_at: string };
      cutoff = run.created_at as string;
    }
    if (!cutoff) cutoff = new Date().toISOString();

    const { data: rowsRaw, error } = await context.supabase
      .from("security_findings_log")
      .select("*")
      .lte("handled_at", cutoff)
      .order("handled_at", { ascending: false })
      .limit(4000);
    if (error) throw new Error(error.message);

    const rows = (rowsRaw ?? []) as any[];
    const visible = data.includeIgnored ? rows : rows.filter((r) => r.status !== "ignored");
    const current = new Map<string, any>();
    const previous = new Map<string, any>();
    for (const r of visible) {
      const key = `${r.scanner_name}:${r.internal_id}`;
      if (!current.has(key)) current.set(key, r);
      else if (!previous.has(key)) previous.set(key, r);
    }

    const added: any[] = [];
    const removed: any[] = [];
    const changed: Array<{ current: any; previous: any; fields: string[] }> = [];
    let unchanged = 0;
    for (const [key, cur] of current.entries()) {
      const prev = previous.get(key);
      if (!prev) { added.push(cur); continue; }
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

    const checksum = await sha256Hex(JSON.stringify({
      cutoff,
      includeIgnored: data.includeIgnored,
      added: added.map((r) => ({ k: `${r.scanner_name}:${r.internal_id}`, s: r.status, sv: r.severity })),
      removed: removed.map((r) => ({ k: `${r.scanner_name}:${r.internal_id}`, s: r.status })),
      changed: changed.map((c) => ({ k: `${c.current.scanner_name}:${c.current.internal_id}`, f: c.fields })),
    }));
    return {
      cutoff,
      run: runInfo,
      includeIgnored: data.includeIgnored,
      added,
      removed,
      changed,
      unchanged,
      total_current: current.size,
      total_previous: previous.size,
      checksum,
      generated_at: new Date().toISOString(),
    };
  });

export const listSecurityRescanRuns = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { data, error } = await context.supabase
      .from("e2e_test_runs")
      .select("id, suite, module, status, created_at")
      .in("module", ["security-smoke", "security-rescan"])
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw new Error(error.message);
    return {
      rows: (data ?? []) as Array<{
        id: string; suite: string; module: string; status: string; created_at: string;
      }>,
    };
  });



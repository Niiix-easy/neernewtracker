/**
 * CRUD para janelas promocionais de plano gratuito.
 * - `listActiveWindows`: público (SSR-safe), retorna apenas janelas ATIVAS agora.
 * - `listAllWindows`/`upsertWindow`/`deleteWindow`: apenas admin.
 * Ações admin são auditadas em `admin_sensitive_audit`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createClient } from "@supabase/supabase-js";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import type { Database } from "@/integrations/supabase/types";

function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

const windowSchema = z.object({
  id: z.string().uuid().optional(),
  plan_slug: z.string().min(1).max(64),
  starts_at: z.string().datetime(),
  ends_at: z.string().datetime(),
  /** Motivo interno — nunca exposto ao público. */
  reason: z.string().min(1).max(200),
  /** Texto exibido na página pública de planos. Se vazio, usa o motivo. */
  public_label: z.string().max(200).optional(),
  active: z.boolean().default(true),
});

async function assertAdmin(ctx: { supabase: any; userId: string }) {
  const { data: isAdmin } = await ctx.supabase.rpc("has_role", {
    _user_id: ctx.userId,
    _role: "admin",
  });
  if (!isAdmin) throw new Error("Forbidden");
}

async function audit(ctx: { supabase: any; userId: string }, action: string, targetId: string | null, details: Record<string, unknown>) {
  try {
    await (ctx.supabase as any).from("admin_sensitive_audit").insert({
      actor_user_id: ctx.userId,
      action,
      target_type: "promotional_free_window",
      target_id: targetId,
      details,
    });
  } catch {}
}

/** Público: janelas ativas AGORA (visíveis em /planos). */
export const listActiveWindows = createServerFn({ method: "GET" }).handler(async () => {
  const supa = publicClient();
  const nowIso = new Date().toISOString();
  const { data, error } = await supa
    .from("promotional_free_windows")
    .select("id, plan_slug, starts_at, ends_at, public_label")
    .eq("active", true)
    .lte("starts_at", nowIso)
    .gte("ends_at", nowIso);
  if (error) throw new Error(error.message);
  return data ?? [];
});

/** Admin: todas as janelas com status calculado (scheduled/active/expired). */
export const listAllWindows = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    await assertAdmin(context);
    const { data, error } = await context.supabase
      .from("promotional_free_windows")
      .select("*")
      .order("starts_at", { ascending: false });
    if (error) throw new Error(error.message);
    const now = Date.now();
    return (data ?? []).map((w: any) => ({
      ...w,
      derived_status: !w.active
        ? "disabled"
        : new Date(w.ends_at).getTime() < now
          ? "expired"
          : new Date(w.starts_at).getTime() > now
            ? "scheduled"
            : "active",
    }));
  });

export const upsertWindow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => windowSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    if (new Date(data.ends_at) <= new Date(data.starts_at)) {
      throw new Error("Data de fim deve ser posterior à data de início.");
    }
    if (data.id) {
      const { error } = await context.supabase
        .from("promotional_free_windows")
        .update({
          plan_slug: data.plan_slug,
          starts_at: data.starts_at,
          ends_at: data.ends_at,
          reason: data.reason,
          public_label: data.public_label?.trim() || data.reason,
          active: data.active,
        })
        .eq("id", data.id);
      if (error) throw new Error(error.message);
      await audit(context, "promo_window_updated", data.id, data);
      return { ok: true, id: data.id };
    }
    const { data: ins, error } = await context.supabase
      .from("promotional_free_windows")
      .insert({
        plan_slug: data.plan_slug,
        starts_at: data.starts_at,
        ends_at: data.ends_at,
        reason: data.reason,
        public_label: data.public_label?.trim() || data.reason,
        active: data.active,
        created_by: context.userId,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    await audit(context, "promo_window_created", ins.id, data);
    return { ok: true, id: ins.id };
  });

export const deleteWindow = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => z.object({ id: z.string().uuid() }).parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    const { error } = await context.supabase
      .from("promotional_free_windows")
      .delete()
      .eq("id", data.id);
    if (error) throw new Error(error.message);
    await audit(context, "promo_window_deleted", data.id, {});
    return { ok: true };
  });

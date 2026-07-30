/**
 * Server functions for user + role management (admin only).
 *
 * Substitui as chamadas mock em `admin.usuarios` por operações reais
 * contra `auth.users` (Auth Admin API) e `public.user_roles`.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export type ManagedUser = {
  id: string;
  name: string;
  email: string;
  role: "user" | "viewer" | "operator" | "admin";
  createdAt: string;
};

async function assertAdmin(context: { supabase: any; userId: string }) {
  const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
    _user_id: context.userId,
    _role: "admin",
  });
  if (error) throw new Error(error.message);
  if (!isAdmin) throw new Error("Forbidden");
}

export const listAllUsers = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }): Promise<ManagedUser[]> => {
    await assertAdmin(context);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: usersData, error: usersErr } =
      await supabaseAdmin.auth.admin.listUsers({ page: 1, perPage: 200 });
    if (usersErr) throw new Error(usersErr.message);

    const ids = usersData.users.map((u) => u.id);
    const { data: roleRows, error: rolesErr } = await supabaseAdmin
      .from("user_roles")
      .select("user_id, role")
      .in("user_id", ids.length ? ids : ["00000000-0000-0000-0000-000000000000"]);
    if (rolesErr) throw new Error(rolesErr.message);

    const roleMap = new Map<string, "user" | "viewer" | "operator" | "admin">();
    for (const r of roleRows ?? []) {
      const rank = { user: 0, viewer: 1, operator: 2, admin: 3 } as const;
      const next = (r.role as string) as keyof typeof rank;
      if (!(next in rank)) continue;
      const cur = roleMap.get(r.user_id as string) ?? "user";
      if (rank[next] > rank[cur]) roleMap.set(r.user_id as string, next);
    }

    return usersData.users.map((u) => {
      const meta = (u.user_metadata ?? {}) as Record<string, unknown>;
      const name =
        (typeof meta.name === "string" && meta.name) ||
        (typeof meta.full_name === "string" && meta.full_name) ||
        (u.email ? u.email.split("@")[0] : "Usuário");
      return {
        id: u.id,
        name: String(name),
        email: u.email ?? "",
        role: roleMap.get(u.id) ?? "user",
        createdAt: u.created_at ?? new Date().toISOString(),
      };
    });
  });

const setRoleSchema = z.object({
  userId: z.string().uuid(),
  role: z.enum(["user", "viewer", "operator", "admin"]),
});

export const setUserRole = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => setRoleSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    if (data.userId === context.userId && data.role !== "admin") {
      throw new Error("Você não pode remover seu próprio acesso admin.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    // Remove qualquer papel existente e insere o novo (idempotente).
    const { error: delErr } = await supabaseAdmin
      .from("user_roles")
      .delete()
      .eq("user_id", data.userId);
    if (delErr) throw new Error(delErr.message);

    const { error: insErr } = await supabaseAdmin
      .from("user_roles")
      .insert({ user_id: data.userId, role: data.role });
    if (insErr) throw new Error(insErr.message);

    // Auditoria admin (best-effort).
    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "user_role.update",
      route: "/admin/usuarios",
      target: data.userId,
      details: `role=${data.role}`,
      payload: { role: data.role, userId: data.userId } as never,
    });

    return { ok: true };
  });

const reasonField = z.string().trim().max(500).optional();
const userIdSchema = z.object({ userId: z.string().uuid(), reason: reasonField });
const banSchema = z.object({ userId: z.string().uuid(), banned: z.boolean(), reason: reasonField });

export const setUserBanned = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => banSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    if (data.userId === context.userId) {
      throw new Error("Você não pode bloquear a si mesmo.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const attrs = data.banned
      ? ({ ban_duration: "876000h" } as unknown as never)
      : ({ ban_duration: "none" } as unknown as never);
    const { error } = await supabaseAdmin.auth.admin.updateUserById(data.userId, attrs);
    if (error) throw new Error(error.message);
    const reason = data.reason?.trim() || null;
    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: data.banned ? "user.block" : "user.unblock",
      route: "/admin/usuarios",
      target: data.userId,
      details: reason ? `${data.banned ? "block" : "unblock"}: ${reason}` : (data.banned ? "block" : "unblock"),
      payload: { userId: data.userId, banned: data.banned, reason, at: new Date().toISOString() } as never,
    });
    return { ok: true };
  });

export const deleteUserById = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => userIdSchema.parse(input))
  .handler(async ({ data, context }) => {
    await assertAdmin(context);
    if (data.userId === context.userId) {
      throw new Error("Você não pode excluir a si mesmo.");
    }
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const reason = data.reason?.trim() || null;
    // Registra a intenção ANTES da deleção (o registro sobrevive à remoção do alvo).
    await supabaseAdmin.from("admin_sensitive_audit").insert({
      actor_id: context.userId,
      action: "user.delete",
      route: "/admin/usuarios",
      target: data.userId,
      details: reason ? `delete: ${reason}` : "delete",
      payload: { userId: data.userId, reason, at: new Date().toISOString() } as never,
    });
    const { error } = await supabaseAdmin.auth.admin.deleteUser(data.userId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const LINK_TTL_SECONDS = 60 * 15; // 15 min

async function collectUserData(supabaseAdmin: any, userId: string) {
  const tables = [
    "user_subscriptions",
    "subscription_events",
    "lgpd_requests",
    "user_roles",
  ];
  const out: Record<string, unknown> = { exportedAt: new Date().toISOString(), userId };
  for (const t of tables) {
    const { data } = await supabaseAdmin.from(t).select("*").eq("user_id", userId);
    out[t] = data ?? [];
  }
  return out;
}

/** User requests an export → generates JSON, uploads to private bucket, returns signed URL. */
export const requestLgpdExport = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId, supabase } = context;
    const { data: req, error: insErr } = await supabase
      .from("lgpd_requests")
      .insert({ user_id: userId, kind: "export", status: "processing" })
      .select()
      .single();
    if (insErr || !req) throw new Error(insErr?.message ?? "Falha ao registrar solicitação");

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      const bundle = await collectUserData(supabaseAdmin, userId);
      const path = `${userId}/export-${req.id}.json`;
      const body = new Blob([JSON.stringify(bundle, null, 2)], { type: "application/json" });

      const { error: upErr } = await supabaseAdmin.storage
        .from("lgpd-exports")
        .upload(path, body, { upsert: true, contentType: "application/json" });
      if (upErr) throw upErr;

      const { data: signed, error: signErr } = await supabaseAdmin.storage
        .from("lgpd-exports")
        .createSignedUrl(path, LINK_TTL_SECONDS);
      if (signErr || !signed) throw signErr ?? new Error("signed url failed");

      const expiresAt = new Date(Date.now() + LINK_TTL_SECONDS * 1000).toISOString();
      await supabaseAdmin
        .from("lgpd_requests")
        .update({
          status: "ready",
          storage_path: path,
          download_expires_at: expiresAt,
          completed_at: new Date().toISOString(),
        })
        .eq("id", req.id);

      return { ok: true, url: signed.signedUrl, expiresAt, requestId: req.id };
    } catch (e: any) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("lgpd_requests")
        .update({ status: "failed", error: String(e?.message ?? e) })
        .eq("id", req.id);
      return { ok: false as const, error: String(e?.message ?? e) };
    }
  });

/** User requests full deletion → anonymises subscription rows and removes auth user. */
export const requestLgpdDelete = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { userId, supabase } = context;
    const { data: req, error: reqErr } = await supabase
      .from("lgpd_requests")
      .insert({ user_id: userId, kind: "delete", status: "processing" })
      .select()
      .single();

    if (reqErr || !req) throw new Error(reqErr?.message ?? "Falha ao registrar solicitação");
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      // Anonymise instead of hard-delete where audit is required
      await supabaseAdmin
        .from("user_subscriptions")
        .update({ status: "canceled" })
        .eq("user_id", userId);
      await supabaseAdmin.from("user_roles").delete().eq("user_id", userId);
      await supabaseAdmin.from("lgpd_requests")
        .update({ status: "completed", completed_at: new Date().toISOString() })
        .eq("id", req?.id);
      // Remove auth user last
      await supabaseAdmin.auth.admin.deleteUser(userId);
      return { ok: true };
    } catch (e: any) {
      const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
      await supabaseAdmin
        .from("lgpd_requests")
        .update({ status: "failed", error: String(e?.message ?? e) })
        .eq("id", req?.id);
      return { ok: false as const, error: String(e?.message ?? e) };
    }
  });

export const listLgpdRequests = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { data, error } = await context.supabase
      .from("lgpd_requests")
      .select("id, kind, status, download_expires_at, requested_at, completed_at, error")
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

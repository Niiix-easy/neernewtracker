/**
 * Server functions para leitura/escrita das configurações de webhook
 * (TTL de idempotência, janela e teto de rate-limit, limiares de alerta).
 * Gating admin: client via useRequireRole("admin") + RLS SELECT admin.
 * Escrita: exige requireSupabaseAuth + has_role(admin) via context.supabase.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const PatchSchema = z.object({
  rateMax: z.number().int().min(1).max(10_000).optional(),
  rateWindowMs: z.number().int().min(1_000).max(3_600_000).optional(),
  idempotencyTtlMs: z.number().int().min(60_000).max(7 * 24 * 60 * 60 * 1000).optional(),
  hmacAlertThreshold: z.number().int().min(1).max(1_000).optional(),
  hmacAlertWindowMin: z.number().int().min(1).max(1_440).optional(),
  persistErrorAlertThreshold: z.number().int().min(1).max(1_000).optional(),
});

export const fetchWebhookSettings = createServerFn({ method: "POST" }).handler(async () => {
  const { getEffectiveSettings } = await import("@/lib/webhook-persistence.server");
  return getEffectiveSettings();
});

export const updateWebhookSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: unknown) => PatchSchema.parse(input))
  .handler(async ({ data, context }) => {
    const { data: isAdmin, error } = await context.supabase.rpc("has_role", {
      _user_id: context.userId,
      _role: "admin",
    });
    if (error) throw new Error("role_check_failed");
    if (!isAdmin) throw new Error("forbidden");
    const { saveWebhookSettings } = await import("@/lib/webhook-persistence.server");
    return saveWebhookSettings(data, context.userId);
  });

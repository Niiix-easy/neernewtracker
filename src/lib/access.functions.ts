/** Server function pública ao app: informa o modo de acesso do usuário. */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

export const getMyAccess = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { getAccessForUser } = await import("@/lib/access.server");
    const access = await getAccessForUser(context.userId);
    return {
      mode: access.mode,
      readOnly: access.readOnly,
      accessEndsAt: access.accessEndsAt,
      reason: access.reason,
    };
  });

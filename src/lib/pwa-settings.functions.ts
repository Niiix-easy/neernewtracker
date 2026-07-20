/**
 * Server functions para configurações do PWA (nome, ícone, cores).
 * Leitura pública (usada pelo botão de instalar e pelo manifesto dinâmico).
 * Escrita apenas para admins.
 */
import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { assertAdmin } from "@/lib/admin-check";
import type { Database } from "@/integrations/supabase/types";

export type PwaSettings = {
  name: string;
  short_name: string;
  description: string;
  icon_url: string;
  theme_color: string;
  background_color: string;
  updated_at: string;
};

const DEFAULTS: PwaSettings = {
  name: "NerTracker",
  short_name: "NerTracker",
  description:
    "Rastreia UTM, atribuição e ROAS dos seus leads e vendas em tempo real.",
  icon_url: "/icon-512.png",
  theme_color: "#10b981",
  background_color: "#0b1220",
  updated_at: new Date(0).toISOString(),
};

function publicClient() {
  const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
  return createClient<Database>(process.env.SUPABASE_URL!, key, {
    auth: { persistSession: false, autoRefreshToken: false, storage: undefined },
    global: {
      fetch: (input, init) => {
        const h = new Headers(init?.headers);
        if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) {
          h.delete("Authorization");
        }
        h.set("apikey", key);
        return fetch(input, { ...init, headers: h });
      },
    },
  });
}

export const getPwaSettings = createServerFn({ method: "GET" }).handler(
  async (): Promise<PwaSettings> => {
    try {
      const supa = publicClient() as unknown as {
        from: (t: string) => {
          select: (c: string) => {
            eq: (col: string, val: unknown) => {
              maybeSingle: () => Promise<{ data: Partial<PwaSettings> | null }>;
            };
          };
        };
      };
      const { data } = await supa
        .from("pwa_settings")
        .select("*")
        .eq("id", true)
        .maybeSingle();
      if (!data) return DEFAULTS;
      return { ...DEFAULTS, ...data };
    } catch {
      return DEFAULTS;
    }
  },
);

const updateSchema = z.object({
  name: z.string().min(1).max(60),
  short_name: z.string().min(1).max(24),
  description: z.string().min(1).max(300),
  // Accepts absolute URL, relative path or inline base64 data URL (uploaded ícone).
  icon_url: z.string().min(1).max(1_500_000),
  theme_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  background_color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
});

export const updatePwaSettings = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) => updateSchema.parse(d))
  .handler(async ({ data, context }) => {
    await assertAdmin(context.supabase, context.userId);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const admin = supabaseAdmin as unknown as {
      from: (t: string) => {
        upsert: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
      };
    };
    const { error } = await admin.from("pwa_settings").upsert({
      id: true,
      ...data,
      updated_at: new Date().toISOString(),
      updated_by: context.userId,
    });
    if (error) throw new Error(error.message);
    return { ok: true as const };
  });

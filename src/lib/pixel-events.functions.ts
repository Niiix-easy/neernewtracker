/**
 * Listagem dos eventos do pixel (admin-only, RLS `has_role(admin)`).
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const listInput = z.object({
  limit: z.number().int().min(1).max(500).default(100),
  key: z.string().max(128).optional(),
  event: z.string().max(64).optional(),
  sinceMinutes: z.number().int().min(1).max(60 * 24 * 7).default(60),
});

export type PixelEventRow = {
  id: string;
  pixel_key: string;
  vid: string | null;
  event: string;
  url: string | null;
  referrer: string | null;
  utm: Record<string, unknown>;
  props: Record<string, unknown>;
  ua: string | null;
  created_at: string;
};

export const listPixelEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => listInput.parse(data))
  .handler(async ({ data, context }) => {
    const since = new Date(Date.now() - data.sinceMinutes * 60_000).toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q = (context.supabase as any)
      .from("pixel_events")
      .select("id,pixel_key,vid,event,url,referrer,utm,props,ua,created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(data.limit);
    if (data.key) q = q.eq("pixel_key", data.key);
    if (data.event) q = q.eq("event", data.event);
    const { data: rows, error } = await q;
    if (error) return { rows: [] as PixelEventRow[], error: error.message };
    return { rows: (rows ?? []) as PixelEventRow[], error: null as string | null };
  });

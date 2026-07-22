/**
 * Listagem dos eventos do pixel (admin-only, RLS `has_role(admin)`).
 */
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { z } from "zod";

const listInput = z.object({
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).max(1_000_000).default(0),
  key: z.string().max(128).optional(),
  event: z.string().max(64).optional(),
  sinceMinutes: z.number().int().min(1).max(60 * 24 * 30).default(60),
});

export type PixelEventRow = {
  id: string;
  pixel_key: string;
  vid: string | null;
  event: string;
  url: string | null;
  referrer: string | null;
  utm: Record<string, string>;
  props: Record<string, string | number | boolean | null>;
  ua: string | null;
  created_at: string;
};

type ListResult = { rows: PixelEventRow[]; error: string | null };

export const listPixelEvents = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => listInput.parse(data))
  .handler(async ({ data, context }): Promise<ListResult> => {
    const since = new Date(Date.now() - data.sinceMinutes * 60_000).toISOString();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let q = (context.supabase as any)
      .from("pixel_events")
      .select("id,pixel_key,vid,event,url,referrer,utm,props,ua,ip_hash,created_at")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .range(data.offset, data.offset + data.limit - 1);
    if (data.key) q = q.eq("pixel_key", data.key);
    if (data.event) q = q.eq("event", data.event);
    const { data: rows, error } = await q;
    if (error) return { rows: [], error: error.message };
    return { rows: (rows ?? []) as PixelEventRow[], error: null };
  });

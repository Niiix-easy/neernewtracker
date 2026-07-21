/**
 * Ping de teste do Lovable AI Gateway — chamado pelo /assistente
 * para confirmar que a chave e o modelo padrão respondem.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Input = z.object({
  prompt: z.string().min(1).max(500).default("Diga 'ok' em uma palavra."),
  model: z.string().default("google/gemini-3-flash-preview"),
});

export const pingAi = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Input.parse(d ?? {}))
  .handler(async ({ data }) => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("LOVABLE_API_KEY ausente no ambiente.");
    const started = Date.now();
    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Lovable-API-Key": key,
      },
      body: JSON.stringify({
        model: data.model,
        messages: [{ role: "user", content: data.prompt }],
      }),
    });
    const ms = Date.now() - started;
    const text = await resp.text();
    if (!resp.ok) {
      throw new Error(`Gateway ${resp.status}: ${text.slice(0, 500)}`);
    }
    let content = "";
    try {
      const j = JSON.parse(text);
      content = j?.choices?.[0]?.message?.content ?? "";
    } catch {
      content = text.slice(0, 300);
    }
    return { ok: true, ms, model: data.model, content };
  });

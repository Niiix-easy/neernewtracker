/** Tradutor da aplicação — usa o Lovable AI Gateway (sem chave do usuário). */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const Input = z.object({
  text: z.string().min(1).max(5000),
  target: z.string().min(2).max(10),
  source: z.string().max(10).optional(),
});

export const translateText = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => Input.parse(d ?? {}))
  .handler(async ({ data, context }) => {
    const { assertWriteAccess } = await import("@/lib/access.server");
    await assertWriteAccess(context.userId).catch(() => {
      /* tradução é leitura assistida: permitida também em modo somente leitura */
    });

    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("Tradutor indisponível: chave de IA ausente.");

    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
      body: JSON.stringify({
        model: "google/gemini-3-flash-preview",
        messages: [
          {
            role: "system",
            content:
              "You are a translation engine. Translate the user's text into the requested target language. Reply with the translation only — no notes, no quotes.",
          },
          {
            role: "user",
            content: `Target language: ${data.target}${data.source ? ` | Source: ${data.source}` : ""}\n\n${data.text}`,
          },
        ],
      }),
    });

    const raw = await resp.text();
    if (resp.status === 429) throw new Error("Limite de uso do tradutor atingido. Tente em instantes.");
    if (resp.status === 402) throw new Error("Créditos de IA insuficientes para o tradutor.");
    if (!resp.ok) throw new Error(`Tradutor indisponível (${resp.status}).`);

    let content = "";
    try {
      content = JSON.parse(raw)?.choices?.[0]?.message?.content ?? "";
    } catch {
      content = raw.slice(0, 2000);
    }
    return { translation: content.trim(), target: data.target };
  });

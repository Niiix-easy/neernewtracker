import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.enum(["claude-3-5-sonnet", "gpt-4o", "google/gemini-2-flash-thinking-exp", "deepseek-v3"]),
});

export const callAiProvider = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d ?? {}))
  .handler(async ({ data }) => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("IA indisponível: chave de IA ausente.");

    const started = Date.now();

    // Mapeamento interno para o Lovable AI Gateway (OpenAI-compatible)
    const providerMap: Record<string, string> = {
      "claude-3-5-sonnet": "anthropic/claude-3-5-sonnet-20240620",
      "gpt-4o": "openai/gpt-4o",
      "google/gemini-2-flash-thinking-exp": "google/gemini-2-flash-thinking-exp",
      "deepseek-v3": "deepseek/deepseek-chat", // DeepSeek v3 via gateway
    };

    const targetModel = providerMap[data.model];
    if (!targetModel) throw new Error("Modelo não suportado.");

    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
      body: JSON.stringify({
        model: targetModel,
        messages: [{ role: "user", content: data.prompt }],
        temperature: 0.7,
      }),
    });

    const raw = await resp.text();
    const ms = Date.now() - started;

    if (resp.status === 429) throw new Error("Limite de uso excedido (Rate Limit).");
    if (resp.status === 402) throw new Error("Créditos de IA insuficientes.");
    if (!resp.ok) throw new Error(`Erro na conexão com ${data.model} (${resp.status}).`);

    let content = "";
    try {
      const parsed = JSON.parse(raw);
      content = parsed?.choices?.[0]?.message?.content ?? "";
    } catch {
      content = raw.slice(0, 2000);
    }

    return { 
      ok: true, 
      ms, 
      content: String(content).trim(), 
      model: data.model,
      provider: data.model.split('-')[0]
    };
  });

/** Ping/chat simples via Lovable AI Gateway — usado nos diagnósticos e no assistente. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().min(1).max(120).optional(),
});

export const pingAi = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d ?? {}))
  .handler(async ({ data }) => {
    const key = process.env.LOVABLE_API_KEY;
    if (!key) throw new Error("IA indisponível: chave de IA ausente.");

    const model = data.model ?? "google/gemini-3-flash-preview";
    const started = Date.now();

    const resp = await fetch("https://ai.gateway.lovable.dev/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json", "Lovable-API-Key": key },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: data.prompt }],
      }),
    });

    const raw = await resp.text();
    const ms = Date.now() - started;

    if (resp.status === 429) throw new Error("Limite de uso da IA atingido. Tente em instantes.");
    if (resp.status === 402) throw new Error("Créditos de IA insuficientes.");
    if (!resp.ok) throw new Error(`IA indisponível (${resp.status}).`);

    let content = "";
    try {
      content = JSON.parse(raw)?.choices?.[0]?.message?.content ?? "";
    } catch {
      content = raw.slice(0, 2000);
    }

    return { ok: true, ms, content: String(content).trim(), model };
  });

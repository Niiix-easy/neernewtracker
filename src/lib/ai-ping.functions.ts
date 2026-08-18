/** Ping/chat simples via Lovable AI Gateway — usado nos diagnósticos e no assistente. */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const Input = z.object({
  prompt: z.string().min(1).max(4000),
  model: z.string().min(1).max(120).optional(),
  apiKey: z.string().optional(),
});

export const pingAi = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => Input.parse(d ?? {}))
  .handler(async ({ data }) => {
    const model = data.model ?? "google/gemini-3-flash-preview";
    const apiKey = data.apiKey;
    const started = Date.now();

    if (!apiKey) {
      const key = process.env.LOVABLE_API_KEY;
      if (!key) throw new Error("IA indisponível: informe sua chave API nas configurações.");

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

      if (resp.status === 429) throw new Error("Limite de uso da IA atingido.");
      if (resp.status === 402) throw new Error("Créditos insuficientes.");
      if (!resp.ok) throw new Error(`IA indisponível (${resp.status}).`);

      let content = "";
      try {
        content = JSON.parse(raw)?.choices?.[0]?.message?.content ?? "";
      } catch {
        content = raw.slice(0, 2000);
      }
      return { ok: true, ms, content: String(content).trim(), model };
    }

    // Chamada direta com a chave do usuário
    const isGemini = model.includes("gemini");
    const url = isGemini 
      ? `https://generativelanguage.googleapis.com/v1beta/models/${model.split('/').pop()}:generateContent?key=${apiKey}`
      : "https://api.openai.com/v1/chat/completions";

    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (!isGemini) headers["Authorization"] = `Bearer ${apiKey}`;

    const body = isGemini 
      ? { contents: [{ parts: [{ text: data.prompt }] }] }
      : { model, messages: [{ role: "user", content: data.prompt }] };

    const resp = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });

    if (!resp.ok) throw new Error(`Erro na API (${resp.status})`);
    const res = await resp.json();
    const ms = Date.now() - started;
    const content = isGemini ? res?.candidates?.[0]?.content?.parts?.[0]?.text : res?.choices?.[0]?.message?.content;

    return { ok: true, ms, content: String(content || "").trim(), model };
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

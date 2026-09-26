import { createFileRoute } from "@tanstack/react-router";
import { GoogleGenAI, Type } from "@google/genai";

export const Route = createFileRoute("/api/public/suggestions")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        try {
          const body = await request.json();
          const { trackers = [], currentTime } = body as { trackers: any[]; currentTime?: string };

          // Initialize Gemini client on server securely
          const apiKey = process.env.GEMINI_API_KEY;
          if (!apiKey) {
            return new Response(JSON.stringify({ error: "Gemini API key is not configured on the server." }), {
              status: 500,
              headers: { "Content-Type": "application/json" }
            });
          }

          const ai = new GoogleGenAI({
            apiKey,
            httpOptions: {
              headers: {
                'User-Agent': 'aistudio-build',
              }
            }
          });

          // Build a clear, structured list of trackers to pass as context
          const simplifiedTrackers = trackers.map((t) => ({
            name: t.name,
            platform: t.platform,
            category: t.category,
            priority: t.priority,
            completed: t.completed,
            spend: t.spend,
            revenue: t.revenue,
            clicks: t.clicks,
            conversions: t.conversions,
            id: t.id
          }));

          const prompt = `Hora local do usuário: ${currentTime || new Date().toLocaleTimeString()}
Histórico de campanhas/tarefas do usuário:
${JSON.stringify(simplifiedTrackers, null, 2)}

Análise as campanhas acima, considerando os dados de faturamento/gasto (ROAS), o status concluído vs pendente, a prioridade e a hora atual. Gere exatamente 3 recomendações super acionáveis para o usuário.
Duas das recomendações devem ser sugestões de otimizações de canais existentes se houver histórico (actionType: 'optimize'), indicando qual canal (trackerId) deve ser otimizado (ex: aumentar orçamento do que tem maior ROAS, pausar canal sem conversão, ajustar UTMs).
Uma recomendação deve sugerir a criação de um novo canal inovador ou meta com base no horário ou lacunas nas categorias (actionType: 'create'), sugerindo qual plataforma, categoria, prioridade e nome ele deve usar.`;

          const response = await ai.models.generateContent({
            model: "gemini-3.8-flash",
            contents: prompt,
            config: {
              systemInstruction: "Você é o assistente inteligente de tráfego pago e produtividade do NerTracker. Sua missão é analisar dados operacionais de tráfego e gerar insights e ações imediatas e acionáveis em português brasileiro (PT-BR). Dê explicações curtas, profissionais e motivadoras baseadas em dados reais.",
              responseMimeType: "application/json",
              responseSchema: {
                type: Type.ARRAY,
                items: {
                  type: Type.OBJECT,
                  properties: {
                    title: { type: Type.STRING, description: "Título curto, atrativo e profissional da sugestão inteligente." },
                    description: { type: Type.STRING, description: "Explicação clara e em português do porquê desta recomendação baseada no histórico ou hora atual." },
                    category: { type: Type.STRING, description: "A categoria correspondente à recomendação (Ex: 'Work', 'Personal', 'Performance')." },
                    priority: { type: Type.STRING, description: "Nível de criticidade sugerido: 'High', 'Medium', ou 'Low'." },
                    actionType: { type: Type.STRING, description: "Tipo de ação recomendado: 'optimize' ou 'create'." },
                    trackerId: { type: Type.STRING, description: "Se actionType for 'optimize', coloque o ID correspondente ao tracker que precisa ser otimizado. Se for 'create', deixe vazio." },
                    suggestedHour: { type: Type.STRING, description: "Melhor horário sugerido para realizar este ajuste (Ex: '10:00', '16:30')." }
                  },
                  required: ["title", "description", "category", "priority", "actionType", "suggestedHour"]
                }
              }
            }
          });

          const suggestions = JSON.parse(response.text || "[]");

          return new Response(JSON.stringify({ suggestions }), {
            status: 200,
            headers: {
              "Content-Type": "application/json",
              "Cache-Control": "no-store"
            }
          });
        } catch (error: any) {
          console.error("Gemini Suggestions Error:", error);
          return new Response(JSON.stringify({ error: error.message || "Failed to generate suggestions" }), {
            status: 500,
            headers: { "Content-Type": "application/json" }
          });
        }
      }
    }
  }
});

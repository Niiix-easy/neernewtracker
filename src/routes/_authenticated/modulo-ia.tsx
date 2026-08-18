import { createFileRoute } from "@tanstack/react-router";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState } from "react";
import { Brain, Send, Bot, Sparkles, Zap, Cpu, MessageSquare, History, RefreshCcw } from "lucide-react";
import { callAiProvider } from "@/lib/ai-hub.functions";
import { toast } from "sonner";
import { ScrollArea } from "@/components/ui/scroll-area";

export const Route = createFileRoute("/_authenticated/modulo-ia")({
  head: () => ({
    meta: [
      { title: "Hub de IA — NerTracker" },
      { name: "description", content: "Central de inteligência artificial conectada aos principais provedores do mercado." },
      { property: "og:title", content: "Hub de IA — NerTracker" },
      { property: "og:description", content: "Central de inteligência artificial conectada aos principais provedores do mercado." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: IAHubPage,
});

type Message = {
  id: string;
  role: "user" | "ai";
  content: string;
  model: string;
  ms?: number;
};

const PROVIDERS = [
  { id: "claude-3-5-sonnet", name: "Claude 3.5 Sonnet", vendor: "Anthropic", icon: Bot, color: "text-orange-500", desc: "Melhor raciocínio e escrita criativa." },
  { id: "gpt-4o", name: "GPT-4o", vendor: "OpenAI", icon: Zap, color: "text-emerald-500", desc: "Referência de mercado em versatilidade." },
  { id: "google/gemini-2-flash-thinking-exp", name: "Gemini 2 Thinking", vendor: "Google", icon: Sparkles, color: "text-blue-500", desc: "Ultra-rápido com foco em lógica profunda." },
  { id: "deepseek-v3", name: "DeepSeek v3", vendor: "DeepSeek", icon: Cpu, color: "text-cyan-500", desc: "Performance de ponta com eficiência otimizada." },
];

function IAHubPage() {
  const [prompt, setPrompt] = useState("");
  const [loading, setLoading] = useState(false);
  const [activeModel, setActiveModel] = useState<any>(PROVIDERS[0]);
  const [history, setHistory] = useState<Message[]>([]);

  const handleSend = async () => {
    if (!prompt.trim() || loading) return;

    const userMsg: Message = { id: Date.now().toString(), role: "user", content: prompt, model: activeModel.id };
    setHistory(prev => [userMsg, ...prev]);
    setPrompt("");
    setLoading(true);

    try {
      // Buscar chaves do localStorage para independência de API externa
      const savedKeys = JSON.parse(localStorage.getItem("neertracker.ai.providers") || "[]");
      const providerId = activeModel.id.includes("claude") ? "anthropic" : 
                         activeModel.id.includes("gpt") ? "openai" : 
                         activeModel.id.includes("gemini") ? "google" : 
                         activeModel.id.includes("deepseek") ? "mistral" : ""; // Mapeamento simplificado
      
      const keyEntry = savedKeys.find((k: any) => k.id === providerId || activeModel.id.startsWith(k.id));
      const apiKey = keyEntry?.apiKey;

      const res = await callAiProvider({ data: { prompt, model: activeModel.id as any, apiKey } });
      const aiMsg: Message = { 
        id: (Date.now() + 1).toString(), 
        role: "ai", 
        content: res.content, 
        model: activeModel.name, 
        ms: res.ms 
      };
      setHistory(prev => [aiMsg, ...prev]);
    } catch (e: any) {
      toast.error("Erro na IA", { description: e.message });
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader 
        title="Hub de Inteligência Artificial" 
        description="Acesse as IAs mais potentes do mercado em um único lugar para otimizar suas campanhas e negócios."
      />

      <div className="grid gap-6 md:grid-cols-4">
        {/* Model Selector */}
        <div className="md:col-span-1 space-y-4">
          <h3 className="text-sm font-semibold uppercase tracking-wider text-muted-foreground px-2">Modelos Disponíveis</h3>
          <div className="space-y-2">
            {PROVIDERS.map((p) => (
              <button
                key={p.id}
                onClick={() => setActiveModel(p)}
                className={`w-full text-left p-3 rounded-xl border transition-all flex items-start gap-3 hover:shadow-md ${
                  activeModel.id === p.id ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'bg-card border-border hover:border-primary/50'
                }`}
              >
                <div className={`mt-1 p-2 rounded-lg bg-background ${p.color}`}>
                  <p.icon className="h-4 w-4" />
                </div>
                <div>
                  <div className="font-semibold text-sm">{p.name}</div>
                  <div className="text-[10px] text-muted-foreground font-medium uppercase">{p.vendor}</div>
                  <p className="text-[11px] text-muted-foreground mt-1 leading-tight">{p.desc}</p>
                </div>
              </button>
            ))}
          </div>

          <Card className="mt-6 bg-muted/30 border-dashed">
            <CardHeader className="p-4">
              <CardTitle className="text-xs flex items-center gap-2">
                <Brain className="h-3 w-3" /> Status do Ner-AI
              </CardTitle>
            </CardHeader>
            <CardContent className="p-4 pt-0 space-y-3">
              <div className="flex justify-between text-xs">
                <span>Latência Média</span>
                <span className="font-mono text-emerald-500">420ms</span>
              </div>
              <div className="flex justify-between text-xs">
                <span>Disponibilidade</span>
                <span className="font-mono text-emerald-500">99.9%</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Chat Interface */}
        <div className="md:col-span-3 space-y-4 flex flex-col h-[700px]">
          <Card className="flex-1 flex flex-col overflow-hidden shadow-lg border-none bg-gradient-to-b from-card to-background">
            <CardHeader className="border-b px-6 py-4 flex flex-row items-center justify-between">
              <div className="flex items-center gap-3">
                <div className={`p-2 rounded-full bg-background ${activeModel.color}`}>
                  <activeModel.icon className="h-5 w-5" />
                </div>
                <div>
                  <CardTitle className="text-base">{activeModel.name}</CardTitle>
                  <CardDescription className="text-xs">Conectado via Ner-AI Gateway</CardDescription>
                </div>
              </div>
              <Button variant="ghost" size="icon" onClick={() => setHistory([])} title="Limpar conversa">
                <RefreshCcw className="h-4 w-4 text-muted-foreground" />
              </Button>
            </CardHeader>
            
            <ScrollArea className="flex-1 p-6">
              {history.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center space-y-4 opacity-40 py-20">
                  <Bot className="h-16 w-16" />
                  <div>
                    <p className="text-lg font-medium">Como posso te ajudar hoje?</p>
                    <p className="text-sm">Envie um prompt para testar o {activeModel.name}.</p>
                  </div>
                </div>
              ) : (
                <div className="space-y-6 pb-4">
                  {[...history].reverse().map((msg) => (
                    <div key={msg.id} className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                      <div className={`max-w-[85%] rounded-2xl p-4 shadow-sm ${
                        msg.role === 'user' 
                          ? 'bg-primary text-primary-foreground rounded-tr-none' 
                          : 'bg-muted border rounded-tl-none'
                      }`}>
                        <div className="flex items-center gap-2 mb-2 opacity-70 text-[10px] font-bold uppercase tracking-wider">
                          {msg.role === 'user' ? <MessageSquare className="h-3 w-3" /> : <Bot className="h-3 w-3" />}
                          {msg.role === 'user' ? 'VOCÊ' : msg.model}
                        </div>
                        <div className="text-sm leading-relaxed whitespace-pre-wrap">{msg.content}</div>
                        {msg.ms && (
                          <div className="mt-2 text-[9px] opacity-50 flex items-center gap-1 justify-end">
                            <Zap className="h-2 w-2" /> {msg.ms}ms
                          </div>
                        )}
                      </div>
                    </div>
                  ))}
                  {loading && (
                    <div className="flex justify-start">
                      <div className="bg-muted border rounded-2xl rounded-tl-none p-4 shadow-sm animate-pulse flex items-center gap-2">
                        <div className="flex gap-1">
                          <span className="w-1.5 h-1.5 bg-foreground/30 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                          <span className="w-1.5 h-1.5 bg-foreground/30 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                          <span className="w-1.5 h-1.5 bg-foreground/30 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                        </div>
                        <span className="text-xs text-muted-foreground font-medium uppercase tracking-tighter">Ner-AI está pensando...</span>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </ScrollArea>

            <div className="p-4 border-t bg-card/50 backdrop-blur-sm">
              <div className="relative group">
                <Input
                  placeholder={`Pergunte algo ao ${activeModel.name}...`}
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                  disabled={loading}
                  className="pr-12 py-6 rounded-xl border-2 focus-visible:ring-primary/20 transition-all bg-background"
                />
                <Button 
                  size="icon" 
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg transition-all hover:scale-105"
                  onClick={handleSend}
                  disabled={loading || !prompt.trim()}
                >
                  <Send className="h-4 w-4" />
                </Button>
              </div>
              <p className="mt-2 text-[10px] text-center text-muted-foreground">
                Potencializado por <strong>Ner-AI Architecture</strong>. As IAs podem cometer erros, valide informações críticas.
              </p>
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useAuth } from "@/lib/mock-auth";
import { toast } from "sonner";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { mockProviders, mockTokenUsage, type Provider } from "@/lib/mock-data";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Send, Zap, Settings2 } from "lucide-react";
import { pingAi } from "@/lib/ai-ping.functions";

export const Route = createFileRoute("/_authenticated/assistente")({
  head: () => ({
    meta: [
      { title: "Assistente IA — NerTracker" },
      { name: "description", content: "Configure provedores e teste o assistente de IA do NerTracker." },
      { property: "og:title", content: "Assistente IA — NerTracker" },
      { property: "og:description", content: "Configure provedores e teste o assistente de IA do NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: AssistentePage,
});

const STORAGE_KEY = "neertracker.ai.providers";

type StoredProvider = Provider & { apiKey?: string; model?: string };

const DEFAULT_MODEL_BY_PROVIDER: Record<string, string> = {
  openai: "gpt-4o-mini",
  anthropic: "claude-3-5-sonnet-latest",
  google: "google/gemini-3-flash-preview",
  mistral: "mistral-large-latest",
};

function AssistentePage() {
  const [prompt, setPrompt] = useState("");
  const [chatResult, setChatResult] = useState<{ content: string; model: string } | null>(null);
  const chatFn = useServerFn(pingAi);
  const { user } = useAuth();
  const isPro = user?.plan === "pro";

  const chatMut = useMutation({
    mutationFn: () => {
      if (!isPro) {
        throw new Error("Acesso exclusivo para assinantes do Plano Pro. Faça o upgrade para usar o assistente.");
      }
      
      // Buscar chave salva
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "[]");
      const googleKey = saved.find((p: any) => p.id === "google")?.apiKey;

      return chatFn({ data: { prompt, model: "google/gemini-3-flash-preview", apiKey: googleKey } });
    },
    onSuccess: (r) => {
      setChatResult(r);
      toast.success("Resposta recebida");
    },
    onError: (e: Error) => toast.error(e.message),
  });


  return (
    <div>
      <PageHeader title="Assistente de IA" description="Converse com seus dados e configure provedores." />
      <MockNotice />
      <Tabs defaultValue="chat">
        <TabsList>
          <TabsTrigger value="chat">Chat</TabsTrigger>
          <TabsTrigger value="providers">Provedores</TabsTrigger>
          <TabsTrigger value="usage">Uso de tokens</TabsTrigger>
        </TabsList>

        <TabsContent value="chat">
          <Card>
            <CardContent className="p-6">
              <div className="mb-4 space-y-3">
                <div className="rounded-lg bg-muted/40 p-3 text-sm">
                  <div className="text-xs text-muted-foreground">Assistente</div>
                  Olá! Posso analisar suas campanhas, sugerir otimizações ou explicar métricas. O que quer saber?
                </div>
                {chatResult && (
                  <div className="rounded-lg bg-primary/10 border border-primary/20 p-3 text-sm">
                    <div className="text-xs text-primary/70 mb-1">{chatResult.model}</div>
                    {chatResult.content}
                  </div>
                )}
              </div>

              <div className="flex gap-2">
                <Textarea 
                  placeholder="Ex: qual campanha teve o melhor ROAS na última semana?" 
                  rows={2} 
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && !e.shiftKey && (e.preventDefault(), chatMut.mutate())}
                />
                <Button 
                  onClick={() => chatMut.mutate()} 
                  disabled={chatMut.isPending || !prompt.trim()}
                >
                  <Send className={chatMut.isPending ? "h-4 w-4 animate-pulse" : "h-4 w-4"} />
                </Button>
              </div>

            </CardContent>
          </Card>
        </TabsContent>

        <TabsContent value="providers">
          <div className="mb-4">
            <AiProviderTest />
          </div>
          <ProvidersList />
        </TabsContent>

        <TabsContent value="usage">
          <Card>
            <CardHeader><CardTitle>Tokens usados nos últimos 7 dias</CardTitle></CardHeader>
            <CardContent>
              <div className="h-64">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={mockTokenUsage}>
                    <CartesianGrid strokeDasharray="3 3" stroke="oklch(0.3 0.025 265)" />
                    <XAxis dataKey="day" stroke="oklch(0.68 0.02 260)" fontSize={12} />
                    <YAxis stroke="oklch(0.68 0.02 260)" fontSize={12} />
                    <Tooltip contentStyle={{ background: "oklch(0.21 0.025 265)", border: "1px solid oklch(0.3 0.025 265)", borderRadius: 8 }} />
                    <Bar dataKey="tokens" fill="oklch(0.72 0.19 155)" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

function ProvidersList() {
  const [providers, setProviders] = useState<StoredProvider[]>(() => mockProviders);
  const [editing, setEditing] = useState<StoredProvider | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as StoredProvider[];
        const merged = mockProviders.map((base) => ({
          ...base,
          ...(saved.find((p) => p.id === base.id) ?? {}),
        }));
        setProviders(merged);
      }
    } catch {
      /* ignore */
    }
  }, []);

  function persist(next: StoredProvider[]) {
    setProviders(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      /* ignore */
    }
  }

  function toggle(id: string, active: boolean) {
    const provider = providers.find((p) => p.id === id);
    if (active && !provider?.apiKey?.trim()) {
      toast.error(`Configure a chave de ${provider?.name ?? "provedor"} antes de ativar.`);
      setEditing(provider ?? null);
      return;
    }
    const next = providers.map((p) => (p.id === id ? { ...p, active } : p));
    persist(next);
    toast.success(`${next.find((p) => p.id === id)?.name} ${active ? "ativado" : "desativado"}`);
  }

  async function save(updated: StoredProvider) {
    const apiKey = updated.apiKey?.trim() ?? "";
    const model = updated.model?.trim() || DEFAULT_MODEL_BY_PROVIDER[updated.id] || "";
    if (!apiKey) {
      toast.error("Informe a API key antes de salvar.");
      return;
    }
    setSaving(true);
    const normalized = { ...updated, apiKey, model, active: true };
    const next = providers.map((p) => (p.id === normalized.id ? normalized : p));
    persist(next);
    setEditing(null);
    setSaving(false);
    toast.success(`Configuração salva para ${normalized.name}`);
  }

  function beginEdit(provider: StoredProvider) {
    setEditing({
      ...provider,
      model: provider.model ?? DEFAULT_MODEL_BY_PROVIDER[provider.id] ?? "",
    });
  }

  return (
    <>
      <div className="grid gap-3 md:grid-cols-2">
        {providers.map((p) => (
          <Card key={p.id}>
            <CardContent className="flex items-center justify-between gap-3 p-4">
              <div className="min-w-0">
                <div className="font-medium truncate">{p.name}</div>
                <div className="flex items-center gap-2 mt-1">
                  <Badge className={p.active ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"}>
                    {p.active ? "ativo" : p.apiKey ? "configurado" : "sem chave"}
                  </Badge>
                  {p.apiKey && (
                    <span className="text-xs text-muted-foreground">chave ••••{p.apiKey.slice(-4)}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Switch
                  checked={p.active}
                  onCheckedChange={(v) => toggle(p.id, v)}
                  aria-label={`Ativar ${p.name}`}
                />
                <Button variant="outline" size="sm" onClick={() => beginEdit(p)}>
                  <Settings2 className="mr-1 h-3.5 w-3.5" />
                  {p.apiKey ? "Editar" : "Configurar"}
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={!!editing} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Configurar {editing?.name}</DialogTitle>
            <DialogDescription>
              A configuração é validada antes de salvar e fica vinculada a este navegador.
            </DialogDescription>
          </DialogHeader>
          {editing && (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="apiKey">API Key</Label>
                <Input
                  id="apiKey"
                  type="password"
                  placeholder="sk-..."
                  value={editing.apiKey ?? ""}
                  onChange={(e) => setEditing({ ...editing, apiKey: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="model">Modelo padrão (opcional)</Label>
                <Input
                  id="model"
                  placeholder="ex: gpt-4o-mini, claude-3-5-sonnet"
                  value={editing.model ?? ""}
                  onChange={(e) => setEditing({ ...editing, model: e.target.value })}
                />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)}>Cancelar</Button>
            <Button
              onClick={() => editing && void save(editing)}
              disabled={saving || !editing?.apiKey?.trim()}
            >
              {saving ? "Salvando…" : "Salvar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

function AiProviderTest() {
  const pingFn = useServerFn(pingAi);
  const [result, setResult] = useState<{ ok: boolean; ms: number; content: string; model: string } | null>(null);
  const mut = useMutation({
    mutationFn: () => pingFn({ data: { prompt: "Responda 'ok' em uma palavra.", model: "google/gemini-3-flash-preview" } }),
    onSuccess: (r) => {
      setResult(r);
      toast.success(`AI Gateway respondeu em ${r.ms}ms`);
    },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Lovable AI Gateway</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="text-xs text-muted-foreground">
          Endpoint: <code className="font-mono">https://ai.gateway.lovable.dev/v1/chat/completions</code>
          <br />
          Modelo padrão: <code className="font-mono">google/gemini-3-flash-preview</code>
        </div>
        <Button size="sm" onClick={() => mut.mutate()} disabled={mut.isPending}>
          <Zap className="mr-2 h-4 w-4" />
          {mut.isPending ? "Testando…" : "Testar chamada real"}
        </Button>
        {result && (
          <div className="rounded-md border border-primary/30 bg-primary/5 p-3 text-sm">
            <div className="mb-1 text-xs text-muted-foreground">
              {result.model} · {result.ms}ms
            </div>
            <div className="font-mono text-xs">{result.content || "(vazio)"}</div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

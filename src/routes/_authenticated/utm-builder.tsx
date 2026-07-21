import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Copy, Trash2, Link as LinkIcon } from "lucide-react";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";

export const Route = createFileRoute("/_authenticated/utm-builder")({
  head: () => ({ meta: [{ title: "Gerador Ner — NerTracker" }] }),
  component: UtmBuilderPage,
});

type SavedLink = {
  id: string;
  finalUrl: string;
  source: string;
  medium: string;
  campaign: string;
  createdAt: string;
};

const STORAGE_KEY = "neertracker.utm.history";

function loadHistory(): SavedLink[] {
  if (typeof window === "undefined") return [];
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "[]");
  } catch {
    return [];
  }
}

function buildUrl(base: string, params: Record<string, string>): string {
  if (!base) return "";
  try {
    const url = new URL(base);
    for (const [k, v] of Object.entries(params)) {
      if (v.trim()) url.searchParams.set(k, v.trim());
    }
    return url.toString();
  } catch {
    return "";
  }
}

const PRESETS = [
  { label: "Meta Ads", source: "facebook", medium: "cpc" },
  { label: "Google Ads", source: "google", medium: "cpc" },
  { label: "TikTok Ads", source: "tiktok", medium: "cpc" },
  { label: "Instagram Bio", source: "instagram", medium: "bio" },
  { label: "E-mail", source: "newsletter", medium: "email" },
];

function UtmBuilderPage() {
  const [base, setBase] = useState("https://sualoja.com/oferta");
  const [source, setSource] = useState("facebook");
  const [medium, setMedium] = useState("cpc");
  const [campaign, setCampaign] = useState("bf2025");
  const [term, setTerm] = useState("");
  const [content, setContent] = useState("");
  const [history, setHistory] = useState<SavedLink[]>([]);

  useEffect(() => setHistory(loadHistory()), []);

  const finalUrl = buildUrl(base, {
    utm_source: source,
    utm_medium: medium,
    utm_campaign: campaign,
    utm_term: term,
    utm_content: content,
  });

  function copy() {
    if (!finalUrl) return toast.error("URL inválida.");
    navigator.clipboard.writeText(finalUrl);
    toast.success("Link copiado.");
  }

  function save() {
    if (!finalUrl) return toast.error("URL inválida.");
    const entry: SavedLink = {
      id: crypto.randomUUID(),
      finalUrl,
      source,
      medium,
      campaign,
      createdAt: new Date().toISOString(),
    };
    const next = [entry, ...history].slice(0, 50);
    setHistory(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    toast.success("Link salvo no histórico.");
  }

  function remove(id: string) {
    const next = history.filter((h) => h.id !== id);
    setHistory(next);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  }

  return (
    <div>
      <PageHeader
        title="Gerador Ner"
        description="Crie links rastreáveis padronizados por canal — copie ou salve no histórico. (Parâmetros padrão utm_* mantidos por compatibilidade universal.)"
      />
      <MockNotice />

      <div className="grid gap-4 lg:grid-cols-5">
        <Card className="lg:col-span-3">
          <CardHeader>
            <CardTitle>Novo link</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {PRESETS.map((p) => (
                <Button
                  key={p.label}
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSource(p.source);
                    setMedium(p.medium);
                  }}
                >
                  {p.label}
                </Button>
              ))}
            </div>

            <div className="space-y-2">
              <Label htmlFor="base">URL de destino</Label>
              <Input id="base" value={base} onChange={(e) => setBase(e.target.value)} />
            </div>

            <div className="grid gap-3 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="source">utm_source *</Label>
                <Input id="source" value={source} onChange={(e) => setSource(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="medium">utm_medium *</Label>
                <Input id="medium" value={medium} onChange={(e) => setMedium(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="campaign">utm_campaign *</Label>
                <Input id="campaign" value={campaign} onChange={(e) => setCampaign(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="term">utm_term</Label>
                <Input id="term" value={term} onChange={(e) => setTerm(e.target.value)} />
              </div>
              <div className="space-y-2 md:col-span-2">
                <Label htmlFor="content">utm_content</Label>
                <Input id="content" value={content} onChange={(e) => setContent(e.target.value)} />
              </div>
            </div>

            <div className="space-y-2">
              <Label>Preview</Label>
              <div className="break-all rounded-md border border-border/60 bg-muted/40 p-3 font-mono text-xs">
                {finalUrl || <span className="text-muted-foreground">URL base inválida</span>}
              </div>
            </div>

            <div className="flex gap-2">
              <Button onClick={copy} disabled={!finalUrl}>
                <Copy className="mr-2 h-4 w-4" /> Copiar
              </Button>
              <Button variant="outline" onClick={save} disabled={!finalUrl}>
                <LinkIcon className="mr-2 h-4 w-4" /> Salvar
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Histórico</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {history.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum link salvo ainda.</p>
            )}
            {history.map((h) => (
              <div key={h.id} className="rounded-md border border-border/60 bg-card/40 p-3">
                <div className="mb-2 flex items-center gap-2 text-xs">
                  <Badge variant="secondary" className="bg-primary/15 text-primary">
                    {h.source}
                  </Badge>
                  <Badge variant="outline">{h.medium}</Badge>
                  <span className="text-muted-foreground">{h.campaign}</span>
                </div>
                <div className="mb-2 break-all font-mono text-xs">{h.finalUrl}</div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      navigator.clipboard.writeText(h.finalUrl);
                      toast.success("Copiado.");
                    }}
                  >
                    <Copy className="mr-1 h-3 w-3" /> Copiar
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(h.id)}>
                    <Trash2 className="mr-1 h-3 w-3" /> Remover
                  </Button>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

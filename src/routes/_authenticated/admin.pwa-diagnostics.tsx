/**
 * Diagnóstico PWA — logs do service worker, status de caches, checklist do
 * navegador e ações de recuperação (unregister SW + limpar caches + reload).
 * Ajuda a identificar por que a instalação falha em um dispositivo específico.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PageHeader } from "@/components/page-parts";
import { useRequireRole } from "@/lib/require-role";
import { Loader2, RefreshCw, Trash2, ExternalLink, Copy, Download } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin/pwa-diagnostics")({
  head: () => ({
    meta: [
      { title: "Diagnóstico PWA — Admin NerTracker" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: PwaDiagnosticsPage,
});

type Check = { id: string; label: string; ok: boolean | null; detail?: string };
type SwInfo = {
  scope: string;
  scriptURL: string;
  state: string;
  updateViaCache: string;
};
type Report = {
  ts: string;
  location: string;
  ua: string;
  checks: Check[];
  sw: SwInfo[];
  caches: { name: string; entries: number }[];
  manifest: { url: string; ok: boolean; status?: number; body?: unknown; error?: string };
  logs: string[];
};

type CompareEntry = {
  label: string;
  cache: string | null;
  network: string | null;
  match: boolean | null;
};
type Comparison = {
  swScriptUrl: string | null;
  swHashCache: string | null;
  swHashNetwork: string | null;
  swMatch: boolean | null;
  manifestUrl: string;
  manifestCacheJson: string | null;
  manifestNetworkJson: string | null;
  fields: CompareEntry[];
};

function PwaDiagnosticsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const [report, setReport] = useState<Report | null>(null);
  const [comparison, setComparison] = useState<Comparison | null>(null);

  const [busy, setBusy] = useState(false);
  const logsRef = useRef<string[]>([]);
  const bipRef = useRef<boolean>(false);

  useEffect(() => {
    const onBip = () => { bipRef.current = true; log("beforeinstallprompt disparou"); };
    const onInstalled = () => log("appinstalled disparou");
    window.addEventListener("beforeinstallprompt", onBip);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onBip);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  const log = (m: string) => {
    logsRef.current = [`${new Date().toISOString()} ${m}`, ...logsRef.current].slice(0, 200);
  };

  const run = useCallback(async () => {
    setBusy(true);
    try {
      const checks: Check[] = [];
      checks.push({ id: "secure", label: "Contexto seguro (HTTPS/localhost)", ok: window.isSecureContext });
      checks.push({
        id: "sw-api",
        label: "Service Worker API disponível",
        ok: "serviceWorker" in navigator,
      });
      checks.push({
        id: "manifest-link",
        label: "<link rel=manifest> presente",
        ok: !!document.querySelector('link[rel="manifest"]'),
      });
      const standalone =
        window.matchMedia?.("(display-mode: standalone)").matches ||
        // @ts-expect-error iOS
        window.navigator.standalone === true;
      checks.push({ id: "standalone", label: "Rodando como app instalado (standalone)", ok: standalone });
      checks.push({
        id: "bip",
        label: "beforeinstallprompt disparou nesta sessão",
        ok: bipRef.current,
        detail: bipRef.current
          ? "Ok — prompt nativo disponível."
          : "Se não disparou: já foi instalado, requisitos ainda não atendidos, ou navegador não suporta (iOS Safari, in-app browsers).",
      });
      const ua = navigator.userAgent;
      const isIos = /iphone|ipad|ipod/i.test(ua) && !/crios|fxios/i.test(ua);
      checks.push({
        id: "ios",
        label: "iOS Safari (usa Compartilhar → Adicionar à Tela de Início)",
        ok: !isIos ? null : true,
        detail: isIos ? "iOS não expõe beforeinstallprompt; a instalação é manual." : undefined,
      });
      const inApp = /(fban|fbav|instagram|line|twitter|wv\))/i.test(ua);
      checks.push({
        id: "inapp",
        label: "Navegador não é in-app (Instagram/Facebook)",
        ok: !inApp,
        detail: inApp ? "In-app browsers bloqueiam PWA install. Abra no Chrome/Safari." : undefined,
      });

      const sw: SwInfo[] = [];
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) {
          const worker = r.active || r.waiting || r.installing;
          sw.push({
            scope: r.scope,
            scriptURL: worker?.scriptURL ?? "(nenhum)",
            state: worker?.state ?? "n/a",
            updateViaCache: r.updateViaCache,
          });
        }
      }

      const caches_: { name: string; entries: number }[] = [];
      if ("caches" in window) {
        const names = await caches.keys();
        for (const n of names) {
          const c = await caches.open(n);
          const keys = await c.keys();
          caches_.push({ name: n, entries: keys.length });
        }
      }

      const manifest = await fetchManifest();

      setReport({
        ts: new Date().toISOString(),
        location: window.location.href,
        ua,
        checks,
        sw,
        caches: caches_,
        manifest,
        logs: [...logsRef.current],
      });

      // Comparativo cache vs rede
      const cmp = await buildComparison(sw[0]?.scriptURL ?? null, manifest);
      setComparison(cmp);
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { if (allowed) run(); }, [allowed, run]);

  const cleanup = async () => {
    setBusy(true);
    try {
      let removed = 0;
      if ("serviceWorker" in navigator) {
        const regs = await navigator.serviceWorker.getRegistrations();
        for (const r of regs) { if (await r.unregister()) removed++; }
      }
      let cachesDel = 0;
      if ("caches" in window) {
        const names = await caches.keys();
        for (const n of names) if (await caches.delete(n)) cachesDel++;
      }
      toast.success("Limpeza concluída", {
        description: `Removidos ${removed} service worker(s) e ${cachesDel} cache(s). A página vai recarregar.`,
      });
      log(`cleanup: ${removed} SW, ${cachesDel} caches`);
      setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      toast.error("Falha na limpeza", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const downloadReport = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `pwa-diagnostics-${Date.now()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const copyReport = async () => {
    if (!report) return;
    await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
    toast.success("Relatório copiado");
  };

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <PageHeader
        title="Diagnóstico PWA"
        description="Verifica pré-requisitos, service worker, caches e manifest para entender por que o install está falhando."
      />

      <div className="flex flex-wrap gap-2">
        <Button onClick={run} disabled={busy} size="sm" variant="outline">
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Rodar diagnóstico
        </Button>
        <Button onClick={cleanup} disabled={busy} size="sm" variant="destructive" data-testid="pwa-cleanup">
          <Trash2 className="mr-2 h-4 w-4" /> Limpar SW + caches e recarregar
        </Button>
        <Button onClick={downloadReport} disabled={!report} size="sm" variant="secondary">
          <Download className="mr-2 h-4 w-4" /> Baixar JSON
        </Button>
        <Button onClick={copyReport} disabled={!report} size="sm" variant="ghost">
          <Copy className="mr-2 h-4 w-4" /> Copiar relatório
        </Button>
        <Button asChild size="sm" variant="ghost">
          <a href="/manifest.webmanifest" target="_blank" rel="noreferrer">
            <ExternalLink className="mr-2 h-4 w-4" /> Ver manifest
          </a>
        </Button>
      </div>

      {report && (
        <>
          <Card>
            <CardHeader><CardTitle className="text-base">Checklist do navegador</CardTitle></CardHeader>
            <CardContent className="space-y-1">
              {report.checks.map((c) => (
                <div key={c.id} className="flex items-start gap-2 text-sm">
                  <Badge variant={c.ok === true ? "default" : c.ok === false ? "destructive" : "secondary"}>
                    {c.ok === true ? "OK" : c.ok === false ? "FALHA" : "N/A"}
                  </Badge>
                  <div className="flex-1">
                    <div>{c.label}</div>
                    {c.detail && <div className="text-xs text-muted-foreground">{c.detail}</div>}
                  </div>
                </div>
              ))}
            </CardContent>
          </Card>

          <div className="grid gap-3 md:grid-cols-2">
            <Card>
              <CardHeader><CardTitle className="text-base">Service Workers ({report.sw.length})</CardTitle></CardHeader>
              <CardContent className="space-y-2 text-xs font-mono">
                {report.sw.length === 0 && <p className="text-muted-foreground">Nenhum SW registrado.</p>}
                {report.sw.map((s, i) => (
                  <div key={i} className="rounded border p-2">
                    <div><b>scope:</b> {s.scope}</div>
                    <div><b>script:</b> {s.scriptURL}</div>
                    <div><b>state:</b> {s.state} · <b>updateViaCache:</b> {s.updateViaCache}</div>
                  </div>
                ))}
              </CardContent>
            </Card>

            <Card>
              <CardHeader><CardTitle className="text-base">Caches ({report.caches.length})</CardTitle></CardHeader>
              <CardContent className="space-y-1 text-xs font-mono">
                {report.caches.length === 0 && <p className="text-muted-foreground">Nenhum cache.</p>}
                {report.caches.map((c) => (
                  <div key={c.name}>{c.name} — {c.entries} entradas</div>
                ))}
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader><CardTitle className="text-base">Manifest</CardTitle></CardHeader>
            <CardContent className="text-xs">
              <div className="mb-1">
                <Badge variant={report.manifest.ok ? "default" : "destructive"}>
                  {report.manifest.ok ? "OK" : "FALHA"}
                </Badge>{" "}
                <span className="font-mono">{report.manifest.url}</span>{" "}
                {report.manifest.status && <span className="text-muted-foreground">HTTP {report.manifest.status}</span>}
              </div>
              {report.manifest.error && <p className="text-destructive">{report.manifest.error}</p>}
              {report.manifest.body != null && (
                <pre className="mt-2 max-h-64 overflow-auto rounded bg-muted p-2">
                  {JSON.stringify(report.manifest.body, null, 2)}
                </pre>
              )}
            </CardContent>
          </Card>

          {comparison && <ComparisonCard cmp={comparison} />}


          <Card>
            <CardHeader><CardTitle className="text-base">Ambiente</CardTitle></CardHeader>
            <CardContent className="space-y-1 text-xs font-mono">
              <div><b>ts:</b> {report.ts}</div>
              <div><b>url:</b> {report.location}</div>
              <div className="break-all"><b>ua:</b> {report.ua}</div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader><CardTitle className="text-base">Log de eventos (sessão)</CardTitle></CardHeader>
            <CardContent>
              {report.logs.length === 0 ? (
                <p className="text-xs text-muted-foreground">Sem eventos capturados nesta sessão.</p>
              ) : (
                <ul className="space-y-0.5 text-xs font-mono">
                  {report.logs.map((l, i) => <li key={i}>{l}</li>)}
                </ul>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}

async function fetchManifest(): Promise<Report["manifest"]> {
  const link = document.querySelector('link[rel="manifest"]') as HTMLLinkElement | null;
  const url = link?.href ?? new URL("/manifest.webmanifest", window.location.origin).href;
  try {
    const r = await fetch(url, { cache: "no-store" });
    let body: unknown = null;
    try { body = await r.json(); } catch { /* not json */ }
    return { url, ok: r.ok, status: r.status, body };
  } catch (e) {
    return { url, ok: false, error: (e as Error).message };
  }
}

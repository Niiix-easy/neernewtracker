import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { z } from "zod";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import {
  Loader2, ExternalLink, CheckCircle2, XCircle, RefreshCw, KeyRound,
  Download, PlayCircle, Search, Ban, Bell, CalendarClock, Lock, Unlock, Copy,
} from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import {
  getFiscalConfig, saveFiscalConfig, testFiscalConnection,
  listFiscalDocuments, getFiscalSyncStatus,
  validateFiscalToken, listFiscalTestLogs,
  runFiscalSyncNow, exportFiscalLogs,
  cancelFiscalSyncJob, listFiscalSyncJobs, getFiscalTestLog,
  saveFiscalAlertSettings, testFiscalAlert,
  getNfFeatureFlag, setNfFeatureFlag, saveFiscalSchedule,
  getFiscalTrend,
} from "@/lib/fiscal.functions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

const searchSchema = z.object({
  deliveryId: fallback(z.string(), "").default(""),
  deliveryIdMode: fallback(z.enum(["exact", "contains"]), "exact").default("exact"),
  onlyErrors: fallback(z.boolean(), false).default(false),
});

export const Route = createFileRoute("/_authenticated/admin/fiscal-sefaz")({
  head: () => ({ meta: [{ title: "Fiscal / SEFAZ — Admin" }, { name: "robots", content: "noindex" }] }),
  validateSearch: zodValidator(searchSchema),
  component: FiscalSefazPage,
});

function FiscalSefazPage() {
  const { allowed, loading } = useRequireRole("admin");
  const qc = useQueryClient();

  const getCfg = useServerFn(getFiscalConfig);
  const saveCfg = useServerFn(saveFiscalConfig);
  const testConn = useServerFn(testFiscalConnection);
  const listDocs = useServerFn(listFiscalDocuments);
  const getStatus = useServerFn(getFiscalSyncStatus);
  const validateToken = useServerFn(validateFiscalToken);
  const listLogs = useServerFn(listFiscalTestLogs);
  const runSync = useServerFn(runFiscalSyncNow);
  const cancelJob = useServerFn(cancelFiscalSyncJob);
  const listJobs = useServerFn(listFiscalSyncJobs);
  const getLog = useServerFn(getFiscalTestLog);
  const exportLogs = useServerFn(exportFiscalLogs);
  const saveAlerts = useServerFn(saveFiscalAlertSettings);
  const testAlert = useServerFn(testFiscalAlert);
  const getFlag = useServerFn(getNfFeatureFlag);
  const setFlag = useServerFn(setNfFeatureFlag);
  const saveSchedule = useServerFn(saveFiscalSchedule);
  const fetchTrend = useServerFn(getFiscalTrend);
  const [trendDays, setTrendDays] = useState(14);
  const trendQ = useQuery({
    queryKey: ["fiscal-trend", trendDays],
    queryFn: () => fetchTrend({ data: { days: trendDays } }),
    refetchInterval: 60_000,
  });

  // Deep-link inicial (ex.: /admin/fiscal-sefaz?deliveryId=...&onlyErrors=true)
  // Validação/normalização/redaction centralizada em `@/lib/fiscal-deeplink`
  // (testada em unit) — reutilizada tanto no banner quanto no audit payload.
  const initialSearch = Route.useSearch();
  const navigate = useNavigate();
  const [deepLinkErrors, setDeepLinkErrors] = useState<string[]>([]);

  const initialSafe = useMemo(() => {
    if (typeof window === "undefined") {
      return {
        deliveryId: initialSearch.deliveryId ?? "",
        deliveryIdMode: (initialSearch.deliveryIdMode ?? "exact") as "exact" | "contains",
        onlyErrors: Boolean(initialSearch.onlyErrors),
      };
    }
    // Import estático via require síncrono seria melhor; usamos leitura crua aqui.
    // Reaproveita as mesmas regras do util (charset, trim, tamanho).
    const sp = new URLSearchParams(window.location.search);
    const raw = (sp.get("deliveryId") ?? "").replace(/[\u0000-\u001F\u007F]/g, "").trim();
    const RE = /^[A-Za-z0-9_\-:.]{1,128}$/;
    return {
      deliveryId: RE.test(raw) ? raw : "",
      deliveryIdMode: (sp.get("deliveryIdMode") === "contains" ? "contains" : "exact") as "exact" | "contains",
      onlyErrors: sp.get("onlyErrors") === "true",
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Filtros/paginação dos logs
  const [logPage, setLogPage] = useState(1);
  const [logSearch, setLogSearch] = useState("");
  const [logDelivery, setLogDelivery] = useState(initialSafe.deliveryId);
  const [logDeliveryMode, setLogDeliveryMode] = useState<"exact" | "contains">(initialSafe.deliveryIdMode);
  const [logEnv, setLogEnv] = useState<"homologacao" | "producao" | "all">("all");
  const [logFrom, setLogFrom] = useState("");
  const [logTo, setLogTo] = useState("");
  const [logOnlyErr, setLogOnlyErr] = useState(initialSafe.onlyErrors);

  const resetDeepLinkFilters = () => {
    setLogDelivery("");
    setLogDeliveryMode("exact");
    setLogOnlyErr(false);
    setLogSearch("");
    setLogEnv("all");
    setLogFrom("");
    setLogTo("");
    setLogPage(1);
    setDeepLinkErrors([]);
    navigate({ to: "/admin/fiscal-sefaz", search: {}, replace: true });
  };

  useEffect(() => {
    if (typeof window === "undefined") return;
    void (async () => {
      const { normalizeFiscalDeepLinkFromSearch } = await import("@/lib/fiscal-deeplink");
      const { recordAttempt } = await import("@/lib/fiscal-deeplink-ratelimit");
      const result = normalizeFiscalDeepLinkFromSearch(new URLSearchParams(window.location.search));
      if (result.errors.length === 0) return;
      setDeepLinkErrors(result.errors);
      toast.error("Deep-link inválido — filtros restaurados para o padrão seguro.");

      // Rate limit: em rajada, agrega auditoria em UMA entrada por janela.
      const decision = recordAttempt(result.errors, result.received);
      void import("@/lib/admin-audit").then(({ logSensitiveAction }) => {
        try {
          if (decision.action === "suppress") return;
          if (decision.action === "log-individual") {
            logSensitiveAction({
              action: "deep_link_rejected",
              actorId: null,
              actorEmail: null,
              route: "/admin/fiscal-sefaz",
              target: "fiscal_deep_link",
              details: JSON.stringify({
                received: result.received,
                invalid: result.invalid,
                reasons: result.errors,
              }),
            });
          } else {
            logSensitiveAction({
              action: "deep_link_rejected",
              actorId: null,
              actorEmail: null,
              route: "/admin/fiscal-sefaz",
              target: "fiscal_deep_link",
              details: JSON.stringify({
                aggregated: true,
                count: decision.count,
                firstAt: decision.firstAt,
                lastAt: decision.lastAt,
                sampleReasons: decision.sampleReasons,
                sampleReceived: decision.sampleReceived,
              }),
            });
          }
        } catch { /* noop */ }
      });
      navigate({ to: "/admin/fiscal-sefaz", search: {}, replace: true });
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);



  const logQueryInput = useMemo(() => ({
    page: logPage, pageSize: 20,
    search: logSearch.trim() || undefined,
    deliveryId: logDelivery.trim() || undefined,
    deliveryIdMode: logDeliveryMode,
    environment: logEnv,
    from: logFrom ? new Date(logFrom).toISOString() : undefined,
    to: logTo ? new Date(new Date(logTo).getTime() + 86_399_000).toISOString() : undefined,
    onlyErrors: logOnlyErr || undefined,
  }), [logPage, logSearch, logDelivery, logDeliveryMode, logEnv, logFrom, logTo, logOnlyErr]);

  const cfgQ = useQuery({ queryKey: ["fiscal-cfg"], queryFn: () => getCfg(), enabled: allowed });
  const docsQ = useQuery({ queryKey: ["fiscal-docs"], queryFn: () => listDocs({ data: { limit: 50 } }), enabled: allowed });
  const statusQ = useQuery({ queryKey: ["fiscal-status"], queryFn: () => getStatus(), enabled: allowed, refetchInterval: 15_000 });
  const logsQ = useQuery({
    queryKey: ["fiscal-logs", logQueryInput],
    queryFn: () => listLogs({ data: logQueryInput }),
    enabled: allowed, refetchInterval: 15_000,
  });
  const jobsQ = useQuery({
    queryKey: ["fiscal-jobs"],
    queryFn: () => listJobs({ data: { page: 1, pageSize: 10 } }),
    enabled: allowed, refetchInterval: 5_000,
  });
  const flagQ = useQuery({ queryKey: ["fiscal-nf-flag"], queryFn: () => getFlag(), enabled: allowed });

  const [form, setForm] = useState({
    environment: "homologacao" as "homologacao" | "producao",
    cnpj: "", razao_social: "",
    certificate_uploaded: false,
    certificate_expires_at: "",
  });
  const [token, setToken] = useState("");
  const [tokenEnv, setTokenEnv] = useState<"homologacao" | "producao">("homologacao");
  const [tokenResult, setTokenResult] = useState<{ ok: boolean; message: string } | null>(null);

  // Alertas
  const [threshold, setThreshold] = useState(20); // %
  const [minEvents, setMinEvents] = useState(5);
  // Agendamento
  const [schedEnabled, setSchedEnabled] = useState(false);
  const [schedHours, setSchedHours] = useState(24);
  // Modal detalhe
  const [detailId, setDetailId] = useState<string | null>(null);

  useEffect(() => {
    const c: any = cfgQ.data?.config;
    if (c) {
      setForm({
        environment: c.environment ?? "homologacao",
        cnpj: c.cnpj ?? "", razao_social: c.razao_social ?? "",
        certificate_uploaded: c.certificate_uploaded ?? false,
        certificate_expires_at: c.certificate_expires_at ? String(c.certificate_expires_at).slice(0, 10) : "",
      });
      setThreshold(Math.round(Number(c.failure_alert_threshold ?? 0.2) * 100));
      setMinEvents(Number(c.failure_alert_min_events ?? 5));
      setSchedEnabled(Boolean(c.schedule_enabled));
      setSchedHours(Number(c.schedule_interval_hours ?? 24));
    }
  }, [cfgQ.data]);

  const saveM = useMutation({
    mutationFn: (d: any) => saveCfg({ data: d }),
    onSuccess: () => { toast.success("Configuração salva."); qc.invalidateQueries({ queryKey: ["fiscal-cfg"] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const testM = useMutation({
    mutationFn: () => testConn(),
    onSuccess: (r: any) => {
      if (r.status === "ok") toast.success(`Conexão OK · ${r.environment}`);
      else toast.error(`Falha (HTTP ${r.statusCode ?? "n/a"})`);
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
      qc.invalidateQueries({ queryKey: ["fiscal-status"] });
      qc.invalidateQueries({ queryKey: ["fiscal-logs"] });
    },
    onError: (e: any) => toast.error(e.message),
  });
  const validateM = useMutation({
    mutationFn: (d: { token: string; environment: "homologacao" | "producao" }) => validateToken({ data: d }),
    onSuccess: (r: any) => {
      setTokenResult({ ok: r.ok, message: r.detail });
      if (r.ok) toast.success(`Token válido · ${r.environment}. Salve como FOCUS_NFE_TOKEN nos Secrets.`);
      else toast.error(`Token inválido (HTTP ${r.statusCode ?? "n/a"})`);
      qc.invalidateQueries({ queryKey: ["fiscal-logs"] });
    },
    onError: (e: any) => { setTokenResult({ ok: false, message: e.message }); toast.error(e.message); },
  });

  const [syncResult, setSyncResult] = useState<any>(null);
  const syncM = useMutation({
    mutationFn: () => runSync(),
    onSuccess: (r: any) => {
      setSyncResult(r);
      if (r.ok) toast.success(`Sync OK · ${r.updated} atualizados · ${r.failed} falhas`);
      else toast.error(`Sync falhou/cancelado: ${r.detail}`);
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
      qc.invalidateQueries({ queryKey: ["fiscal-status"] });
      qc.invalidateQueries({ queryKey: ["fiscal-logs"] });
      qc.invalidateQueries({ queryKey: ["fiscal-docs"] });
      qc.invalidateQueries({ queryKey: ["fiscal-jobs"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const cancelM = useMutation({
    mutationFn: (jobId: string) => cancelJob({ data: { jobId } }),
    onSuccess: () => { toast.success("Cancelamento solicitado."); qc.invalidateQueries({ queryKey: ["fiscal-jobs"] }); },
    onError: (e: any) => toast.error(e.message),
  });

  const alertM = useMutation({
    mutationFn: () => saveAlerts({ data: { threshold: threshold / 100, minEvents } }),
    onSuccess: () => { toast.success("Configuração de alertas salva."); qc.invalidateQueries({ queryKey: ["fiscal-cfg"] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const testAlertM = useMutation({
    mutationFn: () => testAlert(),
    onSuccess: (r: any) => { r.ok ? toast.success(r.detail) : toast.error(r.detail); },
    onError: (e: any) => toast.error(e.message),
  });

  const scheduleM = useMutation({
    mutationFn: () => saveSchedule({ data: { enabled: schedEnabled, intervalHours: schedHours } }),
    onSuccess: (r: any) => {
      toast.success(schedEnabled
        ? `Agendamento ativo · próximo: ${new Date(r.nextRunAt).toLocaleString("pt-BR")}`
        : "Agendamento desativado.");
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const flagM = useMutation({
    mutationFn: (enabled: boolean) => setFlag({ data: { enabled } }),
    onSuccess: (_r, enabled) => {
      toast.success(enabled ? "Emissão de NF liberada para usuários." : "Emissão de NF bloqueada.");
      qc.invalidateQueries({ queryKey: ["fiscal-nf-flag"] });
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  const exportM = useMutation({
    mutationFn: (v: { kind: "test" | "failure"; format: "csv" | "json" }) => exportLogs({
      data: {
        kind: v.kind, format: v.format,
        environment: logEnv,
        from: logFrom ? new Date(logFrom).toISOString() : undefined,
        to: logTo ? new Date(new Date(logTo).getTime() + 86_399_000).toISOString() : undefined,
        onlyErrors: logOnlyErr || undefined,
        deliveryId: logDelivery.trim() || undefined,
        deliveryIdMode: logDeliveryMode,
      },
    }),
    onSuccess: (r: any) => {
      const blob = new Blob([r.body], { type: r.contentType });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = r.filename;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Exportado ${r.filename}`);
    },
    onError: (e: any) => toast.error(e.message),
  });

  if (loading || !allowed) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const hasToken = cfgQ.data?.hasToken;
  const status = statusQ.data;
  const cfg: any = cfgQ.data?.config ?? {};
  const nfEnabled = Boolean(flagQ.data?.enabled);

  return (
    <div>
      <PageHeader
        title="Fiscal / SEFAZ"
        description="Integração Focus NFe — configuração, agendamento, alertas e emissão de NF."
        actions={
          <Button data-testid="fiscal-sync-now" onClick={() => syncM.mutate()} disabled={syncM.isPending || !hasToken}>
            {syncM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
            Sincronizar agora
          </Button>
        }
      />

      {deepLinkErrors.length > 0 && (
        <Card
          data-testid="fiscal-deeplink-error"
          className="mb-4 border-destructive/40 bg-destructive/5"
        >
          <CardContent className="p-4 text-sm">
            <div className="mb-2 flex items-center gap-2 font-medium text-destructive">
              <XCircle className="h-4 w-4" />
              Deep-link com parâmetros inválidos
            </div>
            <ul className="ml-6 list-disc space-y-1 text-xs text-muted-foreground">
              {deepLinkErrors.map((e, i) => (
                <li key={i}>{e}</li>
              ))}
            </ul>
            <div
              data-testid="fiscal-deeplink-rule"
              className="mt-3 rounded-md bg-background/60 p-2 text-xs"
            >
              <div className="mb-1 font-medium">Regras esperadas</div>
              <ul className="ml-4 list-disc space-y-0.5 text-muted-foreground">
                <li><code>deliveryId</code>: letras, números e <code>- _ : .</code> — 1 a 128 caracteres.</li>
                <li><code>deliveryIdMode</code>: <code>exact</code> ou <code>contains</code>.</li>
                <li><code>onlyErrors</code>: <code>true</code> ou <code>false</code>.</li>
              </ul>
            </div>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button
                data-testid="fiscal-deeplink-reset"
                size="sm"
                variant="default"
                onClick={resetDeepLinkFilters}
              >
                Voltar aos filtros padrão
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setDeepLinkErrors([])}
              >
                Fechar
              </Button>
            </div>
          </CardContent>
        </Card>
      )}



      {syncResult && (
        <Card className={`mb-4 ${syncResult.ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5"}`}>
          <CardContent className="flex flex-wrap items-center gap-4 p-4 text-xs">
            {syncResult.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-destructive" />}
            <span><strong>Job:</strong> <code className="font-mono">{String(syncResult.jobId ?? "").slice(0, 8)}…</code></span>
            <span><strong>Ambiente:</strong> {syncResult.environment}</span>
            <span><strong>Processados:</strong> {syncResult.processed}</span>
            <span><strong>Atualizados:</strong> {syncResult.updated}</span>
            <span className={syncResult.failed > 0 ? "text-destructive" : ""}><strong>Falhas:</strong> {syncResult.failed}</span>
            <span><strong>Tempo:</strong> {syncResult.elapsedMs}ms</span>
            <span className="text-muted-foreground">{syncResult.detail}</span>
          </CardContent>
        </Card>
      )}

      <Card className="mb-4 border-primary/30 bg-primary/5">
        <CardContent className="p-4 text-xs text-muted-foreground">
          <strong className="text-foreground">Sobre a API oficial da SEFAZ:</strong> integração direta com as 27 SEFAZs
          exige assinatura XMLDSig com certificado A1/A3 via SOAP — não é executável no runtime do Lovable Cloud (Cloudflare Worker,
          sem libs nativas de crypto XML). O caminho suportado é o gateway fiscal <strong>Focus NFe</strong>, que faz a
          assinatura, comunicação com cada UF e contingência SVC automaticamente.
        </CardContent>
      </Card>

      {!hasToken && (
        <Card className="mb-4 border-yellow-500/40 bg-yellow-500/5">
          <CardContent className="p-4 text-sm">
            <strong>FOCUS_NFE_TOKEN não configurado.</strong> Obtenha o token no painel Focus NFe → Configurações → Token de acesso, valide abaixo e depois salve nos Secrets do Lovable Cloud (nome: <code>FOCUS_NFE_TOKEN</code>).{" "}
            <a className="text-primary underline" href="https://focusnfe.com.br/doc/" target="_blank" rel="noreferrer">
              Documentação <ExternalLink className="inline h-3 w-3" />
            </a>
          </CardContent>
        </Card>
      )}

      {/* Cards de status */}
      <div className="grid gap-4 md:grid-cols-4">
        <StatusCard label="Ambiente" value={status?.environment ?? "—"} />
        <StatusCard label="Emissão NF" value={nfEnabled ? "Liberada" : "Bloqueada"}
          badge={nfEnabled ? "ON" : "OFF"} badgeVariant={nfEnabled ? "default" : "destructive"} />
        <StatusCard label="Último teste"
          value={status?.lastTestAt ? new Date(status.lastTestAt).toLocaleString("pt-BR") : "—"}
          badge={status?.lastTestStatus === "ok" ? "OK" : status?.lastTestStatus === "error" ? "Erro" : undefined}
          badgeVariant={status?.lastTestStatus === "ok" ? "default" : "destructive"} />
        <StatusCard label="Documentos" value={`${status?.total ?? 0} · ${status?.errored ?? 0} c/ erro`}
          sub={status?.lastSyncAt ? `Última sync: ${new Date(status.lastSyncAt).toLocaleString("pt-BR")}` : "Sem sync"} />
      </div>

      {status?.perType && Object.keys(status.perType).length > 0 && (
        <Card className="mt-4">
          <CardHeader><CardTitle className="text-sm">Documentos por tipo</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap gap-2 text-xs">
            {Object.entries(status.perType).map(([kind, s]: any) => (
              <div key={kind} className="rounded border bg-muted/30 px-3 py-2">
                <span className="font-mono uppercase">{kind}</span>: {s.total}
                {s.errors > 0 && <span className="ml-2 text-destructive">· {s.errors} erros</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      {/* Feature flag NF */}
      <Card className="mt-4 border-2">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            {nfEnabled ? <Unlock className="h-4 w-4 text-emerald-600" /> : <Lock className="h-4 w-4 text-destructive" />}
            Emissão de nota fiscal (usuário final)
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center justify-between gap-4">
          <p className="max-w-xl text-xs text-muted-foreground">
            Enquanto <strong>bloqueado</strong>, os usuários não conseguem emitir NF em nenhuma tela.
            Libere apenas após validar token, certificado A1 e ao menos um teste de conexão OK em produção.
          </p>
          <div className="flex items-center gap-3">
            <span className="text-xs">{nfEnabled ? "Liberada" : "Bloqueada"}</span>
            <Switch checked={nfEnabled} onCheckedChange={(v) => flagM.mutate(v)} disabled={flagM.isPending} />
          </div>
        </CardContent>
      </Card>

      {/* Configuração básica */}
      <Card className="mt-4">
        <CardHeader><CardTitle className="text-base">Configuração</CardTitle></CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <Label>Ambiente</Label>
              <Select value={form.environment} onValueChange={(v: any) => setForm({ ...form, environment: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="homologacao">Homologação</SelectItem>
                  <SelectItem value="producao">Produção</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label>CNPJ</Label>
              <Input value={form.cnpj} onChange={(e) => setForm({ ...form, cnpj: e.target.value })} placeholder="00.000.000/0000-00" />
            </div>
            <div className="md:col-span-2">
              <Label>Razão social</Label>
              <Input value={form.razao_social} onChange={(e) => setForm({ ...form, razao_social: e.target.value })} />
            </div>
            <div className="flex items-center gap-2">
              <input id="cert" type="checkbox" checked={form.certificate_uploaded}
                onChange={(e) => setForm({ ...form, certificate_uploaded: e.target.checked })} />
              <Label htmlFor="cert">Certificado A1 já enviado ao painel Focus NFe</Label>
            </div>
            <div>
              <Label>Validade do certificado</Label>
              <Input type="date" value={form.certificate_expires_at}
                onChange={(e) => setForm({ ...form, certificate_expires_at: e.target.value })} />
            </div>
          </div>
          <div className="flex gap-2">
            <Button onClick={() => saveM.mutate({
              ...form,
              cnpj: form.cnpj || null,
              razao_social: form.razao_social || null,
              certificate_expires_at: form.certificate_expires_at ? new Date(form.certificate_expires_at).toISOString() : null,
            })} disabled={saveM.isPending}>Salvar</Button>
            <Button data-testid="fiscal-retest" variant="outline" onClick={() => testM.mutate()} disabled={testM.isPending || !hasToken}>
              {testM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Reexecutar teste
            </Button>
          </div>
          {cfg?.last_test_detail && (
            <div className={`rounded border p-2 text-xs ${cfg.last_test_status === "ok" ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10"}`}>
              {cfg.last_test_status === "ok" ? <CheckCircle2 className="mr-1 inline h-3 w-3" /> : <XCircle className="mr-1 inline h-3 w-3" />}
              {cfg.last_test_detail}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Token */}
      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <KeyRound className="h-4 w-4" /> Atualizar FOCUS_NFE_TOKEN
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <p className="text-xs text-muted-foreground">
            Cole um token novo para validar contra a Focus NFe (não é salvo aqui). Se retornar OK, atualize o secret <code>FOCUS_NFE_TOKEN</code> em <em>Secrets</em> do backend. 401 = token inválido; 403 = sem permissão para o ambiente.
          </p>
          <div className="grid gap-3 md:grid-cols-[1fr_180px]">
            <div>
              <Label>Token</Label>
              <Input type="password" autoComplete="off" value={token}
                onChange={(e) => { setToken(e.target.value); setTokenResult(null); }}
                placeholder="Cole o token Focus NFe" />
            </div>
            <div>
              <Label>Ambiente</Label>
              <Select value={tokenEnv} onValueChange={(v: any) => setTokenEnv(v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="homologacao">Homologação</SelectItem>
                  <SelectItem value="producao">Produção</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <Button size="sm" disabled={validateM.isPending || token.trim().length < 10}
            onClick={() => validateM.mutate({ token: token.trim(), environment: tokenEnv })}>
            {validateM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
            Validar token
          </Button>
          {tokenResult && (
            <div className={`rounded border p-2 text-xs ${tokenResult.ok ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10"}`}>
              {tokenResult.ok ? <CheckCircle2 className="mr-1 inline h-3 w-3" /> : <XCircle className="mr-1 inline h-3 w-3" />}
              {tokenResult.message}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Agendamento + Alertas lado a lado */}
      <div className="mt-4 grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <CalendarClock className="h-4 w-4" /> Agendamento
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex items-center justify-between">
              <Label htmlFor="sched">Sincronização automática</Label>
              <Switch id="sched" checked={schedEnabled} onCheckedChange={setSchedEnabled} />
            </div>
            <div>
              <Label>Intervalo (horas)</Label>
              <Input type="number" min={1} max={168} value={schedHours}
                onChange={(e) => setSchedHours(Math.max(1, Math.min(168, Number(e.target.value) || 24)))} />
              <p className="mt-1 text-[11px] text-muted-foreground">Entre 1h e 168h (7 dias).</p>
            </div>
            <div className="rounded border bg-muted/30 p-2 text-xs">
              <div><strong>Próximo run:</strong> {cfg?.next_run_at ? new Date(cfg.next_run_at).toLocaleString("pt-BR") : "—"}</div>
              <div><strong>Última execução agendada:</strong> {cfg?.last_scheduled_run_at ? new Date(cfg.last_scheduled_run_at).toLocaleString("pt-BR") : "—"}</div>
            </div>
            <Button size="sm" onClick={() => scheduleM.mutate()} disabled={scheduleM.isPending}>
              {scheduleM.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Salvar agendamento
            </Button>
            <p className="text-[11px] text-muted-foreground">
              O cron externo aciona o hook <code>/api/public/hooks/fiscal-sync</code> a cada hora; se o próximo run
              já venceu e o agendamento está ativo, a sincronização executa.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Bell className="h-4 w-4" /> Alertas de falha (Slack)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label>Limite de falhas (%)</Label>
              <Input type="number" min={0} max={100} value={threshold}
                onChange={(e) => setThreshold(Math.max(0, Math.min(100, Number(e.target.value) || 0)))} />
              <p className="mt-1 text-[11px] text-muted-foreground">Dispara quando <em>failed / processed</em> ≥ limite.</p>
            </div>
            <div>
              <Label>Mínimo de eventos por run</Label>
              <Input type="number" min={1} max={1000} value={minEvents}
                onChange={(e) => setMinEvents(Math.max(1, Math.min(1000, Number(e.target.value) || 1)))} />
              <p className="mt-1 text-[11px] text-muted-foreground">Ignora alerta em runs pequenos (ruído).</p>
            </div>
            <div className="flex gap-2">
              <Button size="sm" onClick={() => alertM.mutate()} disabled={alertM.isPending}>
                {alertM.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Salvar
              </Button>
              <Button size="sm" variant="outline" onClick={() => testAlertM.mutate()} disabled={testAlertM.isPending}>
                {testAlertM.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Testar alerta
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Jobs de sincronização */}
      <Card className="mt-4">
        <CardHeader><CardTitle className="text-base">Jobs de sincronização (últimos 10)</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Job</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Origem</TableHead>
                <TableHead>Ambiente</TableHead>
                <TableHead className="text-right">Proc/OK/Falhas</TableHead>
                <TableHead>Tempo</TableHead>
                <TableHead>Início</TableHead>
                <TableHead>Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(jobsQ.data?.items ?? []).length === 0 ? (
                <TableRow><TableCell colSpan={8} className="py-6 text-center text-sm text-muted-foreground">Nenhum job registrado.</TableCell></TableRow>
              ) : (jobsQ.data!.items as any[]).map((j) => {
                const active = j.status === "running" || j.status === "queued";
                return (
                  <TableRow key={j.id}>
                    <TableCell className="font-mono text-xs">{String(j.id).slice(0, 8)}…</TableCell>
                    <TableCell>
                      <Badge className={
                        j.status === "done" ? "bg-emerald-500/15 text-emerald-600"
                          : j.status === "running" ? "bg-blue-500/15 text-blue-600"
                            : j.status === "canceled" ? "bg-amber-500/15 text-amber-600"
                              : j.status === "failed" ? "bg-destructive/15 text-destructive"
                                : "bg-muted"
                      }>{j.status}{j.cancel_requested && j.status === "running" ? " (cancelando…)" : ""}</Badge>
                    </TableCell>
                    <TableCell className="text-xs">{j.scheduled ? "agendado" : "manual"}</TableCell>
                    <TableCell className="text-xs"><Badge variant="outline">{j.environment}</Badge></TableCell>
                    <TableCell className="text-right text-xs">
                      {j.processed}/{j.updated}/<span className={j.failed > 0 ? "text-destructive" : ""}>{j.failed}</span>
                    </TableCell>
                    <TableCell className="text-xs">{j.elapsed_ms ? `${j.elapsed_ms}ms` : "—"}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{j.started_at ? new Date(j.started_at).toLocaleString("pt-BR") : "—"}</TableCell>
                    <TableCell className="flex gap-2">
                      {active && (
                        <Button size="sm" variant="outline" onClick={() => cancelM.mutate(j.id)} disabled={cancelM.isPending}>
                          <Ban className="mr-1 h-3 w-3" /> Cancelar
                        </Button>
                      )}
                      {!active && (
                        <Button size="sm" variant="outline" onClick={() => syncM.mutate()} disabled={syncM.isPending || !hasToken}>
                          <RefreshCw className="mr-1 h-3 w-3" /> Reexecutar
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Logs de teste (linhas clicáveis abrem modal de detalhe) */}
      <Card className="mt-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Logs de teste de conexão</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button data-testid="fiscal-export-test-csv" size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "test", format: "csv" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> CSV
            </Button>
            <Button data-testid="fiscal-export-test-json" size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "test", format: "json" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> JSON
            </Button>
            <Button data-testid="fiscal-export-fail-csv" size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "failure", format: "csv" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> Falhas CSV
            </Button>
            <Button data-testid="fiscal-export-fail-json" size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "failure", format: "json" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> Falhas JSON
            </Button>

          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-[1fr_200px_130px_160px_160px_160px_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input className="pl-7" placeholder="Buscar por endpoint, status, mensagem, delivery id…"
                value={logSearch} onChange={(e) => { setLogSearch(e.target.value); setLogPage(1); }} />
            </div>
            <Input data-testid="fiscal-log-delivery" placeholder={logDeliveryMode === "exact" ? "Delivery ID exato" : "Contém…"}
              value={logDelivery} onChange={(e) => { setLogDelivery(e.target.value); setLogPage(1); }} />

            <Select value={logDeliveryMode} onValueChange={(v: any) => { setLogDeliveryMode(v); setLogPage(1); }}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="exact">Exato</SelectItem>
                <SelectItem value="contains">Contém</SelectItem>
              </SelectContent>
            </Select>
            <Select value={logEnv} onValueChange={(v: any) => { setLogEnv(v); setLogPage(1); }}>
              <SelectTrigger><SelectValue placeholder="Ambiente" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="all">Todos ambientes</SelectItem>
                <SelectItem value="homologacao">Homologação</SelectItem>
                <SelectItem value="producao">Produção</SelectItem>
              </SelectContent>
            </Select>
            <Input type="date" value={logFrom} onChange={(e) => { setLogFrom(e.target.value); setLogPage(1); }} />
            <Input type="date" value={logTo} onChange={(e) => { setLogTo(e.target.value); setLogPage(1); }} />
            <label className="flex items-center gap-2 text-xs">
              <input data-testid="fiscal-log-only-errors" type="checkbox" checked={logOnlyErr} onChange={(e) => { setLogOnlyErr(e.target.checked); setLogPage(1); }} />
              Só erros
            </label>
          </div>

          {/* Resumo de filtros ativos + prévia de registros */}
          <div className="flex flex-wrap items-center gap-2 rounded-md border border-dashed p-2 text-xs">
            <span className="text-muted-foreground">Filtros ativos:</span>
            {logSearch && <Badge variant="secondary">busca: “{logSearch}”</Badge>}
            {logDelivery && <Badge variant="secondary">delivery {logDeliveryMode === "exact" ? "=" : "~"} {logDelivery}</Badge>}
            {logEnv !== "all" && <Badge variant="secondary">ambiente: {logEnv}</Badge>}
            {logFrom && <Badge variant="secondary">de {logFrom}</Badge>}
            {logTo && <Badge variant="secondary">até {logTo}</Badge>}
            {logOnlyErr && <Badge className="bg-destructive/15 text-destructive">somente falhas</Badge>}
            {!logSearch && !logDelivery && logEnv === "all" && !logFrom && !logTo && !logOnlyErr && (
              <span className="text-muted-foreground">nenhum</span>
            )}
            <span className="ml-auto font-medium">
              Prévia: {logsQ.isFetching ? "…" : (logsQ.data?.total ?? 0)} registro(s) — a exportação usará estes filtros
            </span>
            {(logSearch || logDelivery || logEnv !== "all" || logFrom || logTo || logOnlyErr) && (
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs"
                onClick={() => { setLogSearch(""); setLogDelivery(""); setLogEnv("all"); setLogFrom(""); setLogTo(""); setLogOnlyErr(false); setLogPage(1); }}>
                Limpar
              </Button>
            )}
          </div>




          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ambiente</TableHead>
                <TableHead>Endpoint</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Latência</TableHead>
                <TableHead>Delivery</TableHead>
                <TableHead>Resposta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(logsQ.data?.items ?? []).length === 0 ? (
                <TableRow><TableCell colSpan={7} className="py-6 text-center text-sm text-muted-foreground">Nenhum registro para os filtros atuais.</TableCell></TableRow>
              ) : (logsQ.data!.items as any[]).map((l) => (
                <TableRow key={l.id} className="cursor-pointer hover:bg-muted/40" onClick={() => setDetailId(l.id)}>
                  <TableCell className="text-xs text-muted-foreground">{new Date(l.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs"><Badge variant="outline">{l.environment}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{l.endpoint}</TableCell>
                  <TableCell>
                    <Badge className={l.ok ? "bg-emerald-500/15 text-emerald-600" : "bg-destructive/15 text-destructive"}>
                      {l.ok ? "OK" : (l.status_code ?? "erro")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{l.latency_ms ? `${l.latency_ms}ms` : "—"}</TableCell>
                  <TableCell className="font-mono text-xs">{l.delivery_id ?? "—"}</TableCell>
                  <TableCell className="max-w-[320px] truncate text-xs text-muted-foreground" title={l.detail ?? ""}>{l.detail ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
            <span>{logsQ.data ? `${logsQ.data.total} registros · página ${logsQ.data.page}/${logsQ.data.totalPages}` : "—"}</span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={logPage <= 1} onClick={() => setLogPage((p) => Math.max(1, p - 1))}>Anterior</Button>
              <Button size="sm" variant="outline" disabled={!logsQ.data || logPage >= (logsQ.data.totalPages ?? 1)}
                onClick={() => setLogPage((p) => p + 1)}>Próxima</Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Painel de tendências: contagem por status e Delivery IDs com mais falhas */}
      <Card className="mt-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Tendências (últimos {trendDays} dias)</CardTitle>
          <div className="flex items-center gap-2">
            <Select value={String(trendDays)} onValueChange={(v) => setTrendDays(Number(v))}>
              <SelectTrigger className="h-8 w-[110px]"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="7">7 dias</SelectItem>
                <SelectItem value="14">14 dias</SelectItem>
                <SelectItem value="30">30 dias</SelectItem>
                <SelectItem value="60">60 dias</SelectItem>
                <SelectItem value="90">90 dias</SelectItem>
              </SelectContent>
            </Select>
            <Button size="sm" variant="outline" onClick={() => trendQ.refetch()} disabled={trendQ.isFetching}>
              <RefreshCw className={`mr-1 h-3 w-3 ${trendQ.isFetching ? "animate-spin" : ""}`} /> Atualizar
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Sucessos</p>
              <p className="text-2xl font-semibold text-emerald-600">{trendQ.data?.totals.ok ?? "—"}</p>
            </div>
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Falhas</p>
              <p className="text-2xl font-semibold text-destructive">{trendQ.data?.totals.error ?? "—"}</p>
            </div>
            <div className="rounded-md border p-3">
              <p className="text-xs text-muted-foreground">Taxa de erro</p>
              <p className="text-2xl font-semibold">
                {trendQ.data
                  ? `${(((trendQ.data.totals.error) / Math.max(1, trendQ.data.totals.ok + trendQ.data.totals.error)) * 100).toFixed(1)}%`
                  : "—"}
              </p>
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Por dia</p>
            <div className="flex items-end gap-1 overflow-x-auto rounded-md border p-2" style={{ minHeight: 90 }}>
              {(trendQ.data?.byDayStatus ?? []).length === 0 ? (
                <span className="text-xs text-muted-foreground">Sem dados no período.</span>
              ) : (trendQ.data!.byDayStatus.map((d) => {
                const total = d.ok + d.error;
                const max = Math.max(...trendQ.data!.byDayStatus.map((x) => x.ok + x.error), 1);
                const h = Math.round((total / max) * 70) + 4;
                const errPct = total ? Math.round((d.error / total) * 100) : 0;
                return (
                  <div key={d.day} className="flex flex-col items-center gap-1" title={`${d.day} · ok=${d.ok} · erro=${d.error}`}>
                    <div className="flex w-6 flex-col overflow-hidden rounded-sm bg-emerald-500/30" style={{ height: h }}>
                      <div className="w-full bg-destructive/70" style={{ height: `${errPct}%` }} />
                    </div>
                    <span className="text-[10px] text-muted-foreground">{d.day.slice(5)}</span>
                  </div>
                );
              }))}
            </div>
          </div>

          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Top Delivery IDs com falhas</p>
            {(trendQ.data?.topDeliveries ?? []).length === 0 ? (
              <p className="text-xs text-muted-foreground">Nenhuma falha correlacionada a Delivery ID no período.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Delivery ID</TableHead>
                    <TableHead>Falhas</TableHead>
                    <TableHead>Último status</TableHead>
                    <TableHead>Última ocorrência</TableHead>
                    <TableHead className="text-right">Ações</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {trendQ.data!.topDeliveries.map((d) => (
                    <TableRow key={d.delivery_id}>
                      <TableCell className="font-mono text-xs">{d.delivery_id}</TableCell>
                      <TableCell><Badge className="bg-destructive/15 text-destructive">{d.failures}</Badge></TableCell>
                      <TableCell className="text-xs">{d.last_status ?? "—"}</TableCell>
                      <TableCell className="text-xs text-muted-foreground">{new Date(d.last_at).toLocaleString("pt-BR")}</TableCell>
                      <TableCell className="text-right">
                        <Button size="sm" variant="outline" onClick={() => {
                          setLogDelivery(d.delivery_id);
                          setLogDeliveryMode("exact");
                          setLogOnlyErr(true);
                          setLogPage(1);
                        }}>
                          Filtrar
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </Card>



      <Card className="mt-4">
        <CardHeader><CardTitle className="text-base">Documentos recentes</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ref</TableHead><TableHead>Tipo</TableHead><TableHead>Status</TableHead>
                <TableHead>Número/Série</TableHead><TableHead className="text-right">Valor</TableHead><TableHead>Data</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(docsQ.data ?? []).length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">Nenhum documento sincronizado.</TableCell></TableRow>
              ) : (docsQ.data as any[]).map((d) => (
                <TableRow key={d.id}>
                  <TableCell className="font-mono text-xs">{d.ref}</TableCell>
                  <TableCell><Badge variant="outline">{d.kind}</Badge></TableCell>
                  <TableCell><Badge className={d.status === "autorizado" ? "bg-emerald-500/15 text-emerald-600" : d.status?.includes("erro") ? "bg-destructive/15 text-destructive" : "bg-muted"}>{d.status}</Badge></TableCell>
                  <TableCell className="text-xs">{d.numero ? `${d.numero}/${d.serie ?? "-"}` : "—"}</TableCell>
                  <TableCell className="text-right text-xs">{d.valor_total != null ? `R$ ${Number(d.valor_total).toFixed(2)}` : "—"}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{new Date(d.created_at).toLocaleString("pt-BR")}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Retenção: veja <Link to="/admin/retention" className="text-primary underline">/admin/retention</Link>.
      </p>

      <LogDetailDialog id={detailId} onClose={() => setDetailId(null)} fetcher={getLog} />
    </div>
  );
}

function LogDetailDialog({ id, onClose, fetcher }: { id: string | null; onClose: () => void; fetcher: any }) {
  const q = useQuery({
    queryKey: ["fiscal-log", id],
    queryFn: () => fetcher({ data: { id } }),
    enabled: !!id,
  });
  const copy = (text: string) => { navigator.clipboard.writeText(text); toast.success("Copiado."); };
  const row: any = q.data;
  return (
    <Dialog open={!!id} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-3xl">
        <DialogHeader>
          <DialogTitle>Detalhe do log fiscal</DialogTitle>
          <DialogDescription>Request/response resumidos, stack e correlação com Delivery ID / Job.</DialogDescription>
        </DialogHeader>
        {q.isLoading || !row ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-2 gap-2">
              <Info label="Quando">{new Date(row.created_at).toLocaleString("pt-BR")}</Info>
              <Info label="Ambiente"><Badge variant="outline">{row.environment}</Badge></Info>
              <Info label="Endpoint"><code className="font-mono">{row.endpoint}</code></Info>
              <Info label="Status">
                <Badge className={row.ok ? "bg-emerald-500/15 text-emerald-600" : "bg-destructive/15 text-destructive"}>
                  {row.ok ? "OK" : (row.status_code ?? "erro")}
                </Badge>
              </Info>
              <Info label="Latência">{row.latency_ms ? `${row.latency_ms}ms` : "—"}</Info>
              <Info label="Ator">{row.actor_id ?? "sistema"}</Info>
              <Info label="Delivery ID">
                {row.delivery_id
                  ? <button className="inline-flex items-center gap-1 font-mono hover:underline" onClick={() => copy(row.delivery_id)}>{row.delivery_id}<Copy className="h-3 w-3" /></button>
                  : "—"}
              </Info>
              <Info label="Job ID">
                {row.job_id
                  ? <button className="inline-flex items-center gap-1 font-mono hover:underline" onClick={() => copy(row.job_id)}>{String(row.job_id).slice(0, 8)}…<Copy className="h-3 w-3" /></button>
                  : "—"}
              </Info>
            </div>
            {row.detail && (
              <CollapsibleBlock title="Mensagem" text={row.detail} onCopy={copy} />
            )}
            {row.request_payload && (
              <CollapsibleBlock title="Request completo"
                text={JSON.stringify(row.request_payload, null, 2)} onCopy={copy} />
            )}
            {row.response_payload && (
              <CollapsibleBlock title="Response completo"
                text={JSON.stringify(row.response_payload, null, 2)} onCopy={copy} />
            )}
            {row.stack && (
              <CollapsibleBlock title="Stack" text={row.stack} tone="destructive" onCopy={copy} />
            )}
            <div className="flex gap-2 pt-2">
              <Button size="sm" variant="secondary" onClick={() => copy(
                `[fiscal-log] id=${row.id} env=${row.environment} endpoint=${row.endpoint} status=${row.status_code ?? "-"} delivery=${row.delivery_id ?? "-"} job=${row.job_id ?? "-"}`
              )}>
                <Copy className="mr-1 h-3 w-3" /> Copiar resumo
              </Button>
              <Button size="sm" variant="secondary" onClick={() => copy(JSON.stringify(row, null, 2))}>
                <Copy className="mr-1 h-3 w-3" /> Copiar tudo (JSON)
              </Button>
            </div>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CollapsibleBlock({ title, text, tone, onCopy }: { title: string; text: string; tone?: "destructive"; onCopy: (t: string) => void }) {
  const [open, setOpen] = useState(true);
  const bg = tone === "destructive" ? "bg-destructive/10" : "bg-muted/40";
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <button className="text-[11px] uppercase text-muted-foreground hover:underline" onClick={() => setOpen((o) => !o)}>
          {open ? "▾" : "▸"} {title}
        </button>
        <Button size="sm" variant="ghost" className="h-6 px-2 text-[11px]" onClick={() => onCopy(text)}>
          <Copy className="mr-1 h-3 w-3" /> Copiar
        </Button>
      </div>
      {open && <pre className={`max-h-60 overflow-auto rounded border p-2 text-[11px] ${bg}`}>{text}</pre>}
    </div>
  );
}

function Info({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="text-[11px] uppercase text-muted-foreground">{label}</div>
      <div>{children}</div>
    </div>
  );
}

function StatusCard({ label, value, sub, badge, badgeVariant }: { label: string; value: string; sub?: string; badge?: string; badgeVariant?: "default" | "destructive" }) {
  return (
    <Card>
      <CardContent className="p-4">
        <div className="text-xs uppercase tracking-wide text-muted-foreground">{label}</div>
        <div className="mt-1 flex items-center gap-2 text-sm font-medium">
          {value}
          {badge && <Badge variant={badgeVariant === "destructive" ? "destructive" : "default"}>{badge}</Badge>}
        </div>
        {sub && <div className="mt-1 text-[11px] text-muted-foreground">{sub}</div>}
      </CardContent>
    </Card>
  );
}

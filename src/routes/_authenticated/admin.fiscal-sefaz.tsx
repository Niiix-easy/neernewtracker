import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, ExternalLink, CheckCircle2, XCircle, RefreshCw, KeyRound, Download, PlayCircle, Search } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import {
  getFiscalConfig, saveFiscalConfig, testFiscalConnection,
  listFiscalDocuments, getFiscalSyncStatus,
  validateFiscalToken, listFiscalTestLogs,
  runFiscalSyncNow, exportFiscalLogs,
} from "@/lib/fiscal.functions";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export const Route = createFileRoute("/_authenticated/admin/fiscal-sefaz")({
  head: () => ({ meta: [{ title: "Fiscal / SEFAZ — Admin" }, { name: "robots", content: "noindex" }] }),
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
  const exportLogs = useServerFn(exportFiscalLogs);

  // Filtros/paginação dos logs
  const [logPage, setLogPage] = useState(1);
  const [logSearch, setLogSearch] = useState("");
  const [logEnv, setLogEnv] = useState<"homologacao" | "producao" | "all">("all");
  const [logFrom, setLogFrom] = useState("");
  const [logTo, setLogTo] = useState("");
  const [logOnlyErr, setLogOnlyErr] = useState(false);

  const logQueryInput = useMemo(() => ({
    page: logPage, pageSize: 20,
    search: logSearch.trim() || undefined,
    environment: logEnv,
    from: logFrom ? new Date(logFrom).toISOString() : undefined,
    to: logTo ? new Date(new Date(logTo).getTime() + 86_399_000).toISOString() : undefined,
    onlyErrors: logOnlyErr || undefined,
  }), [logPage, logSearch, logEnv, logFrom, logTo, logOnlyErr]);

  const cfgQ = useQuery({ queryKey: ["fiscal-cfg"], queryFn: () => getCfg(), enabled: allowed });
  const docsQ = useQuery({ queryKey: ["fiscal-docs"], queryFn: () => listDocs({ data: { limit: 50 } }), enabled: allowed });
  const statusQ = useQuery({ queryKey: ["fiscal-status"], queryFn: () => getStatus(), enabled: allowed, refetchInterval: 15_000 });
  const logsQ = useQuery({
    queryKey: ["fiscal-logs", logQueryInput],
    queryFn: () => listLogs({ data: logQueryInput }),
    enabled: allowed, refetchInterval: 15_000,
  });


  const [form, setForm] = useState({
    environment: "homologacao" as "homologacao" | "producao",
    cnpj: "", razao_social: "",
    certificate_uploaded: false,
    certificate_expires_at: "",
  });
  const [token, setToken] = useState("");
  const [tokenEnv, setTokenEnv] = useState<"homologacao" | "producao">("homologacao");
  const [tokenResult, setTokenResult] = useState<{ ok: boolean; message: string } | null>(null);

  useEffect(() => {
    const c: any = cfgQ.data?.config;
    if (c) setForm({
      environment: c.environment ?? "homologacao",
      cnpj: c.cnpj ?? "", razao_social: c.razao_social ?? "",
      certificate_uploaded: c.certificate_uploaded ?? false,
      certificate_expires_at: c.certificate_expires_at ? String(c.certificate_expires_at).slice(0, 10) : "",
    });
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
      if (r.ok) toast.success(`Token válido · ${r.environment}. Agora salve como FOCUS_NFE_TOKEN nos Secrets.`);
      else toast.error(`Token inválido (HTTP ${r.statusCode ?? "n/a"})`);
      qc.invalidateQueries({ queryKey: ["fiscal-logs"] });
    },
    onError: (e: any) => {
      setTokenResult({ ok: false, message: e.message });
      toast.error(e.message);
    },
  });

  const [syncResult, setSyncResult] = useState<any>(null);
  const syncM = useMutation({
    mutationFn: () => runSync(),
    onSuccess: (r: any) => {
      setSyncResult(r);
      if (r.ok) toast.success(`Sync OK · ${r.updated} atualizados · ${r.failed} falhas`);
      else toast.error(`Sync falhou: ${r.detail}`);
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
      qc.invalidateQueries({ queryKey: ["fiscal-status"] });
      qc.invalidateQueries({ queryKey: ["fiscal-logs"] });
      qc.invalidateQueries({ queryKey: ["fiscal-docs"] });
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

  return (
    <div>
      <PageHeader
        title="Fiscal / SEFAZ"
        description="Integração Focus NFe — configuração, teste e sincronização."
        actions={
          <Button data-testid="fiscal-sync-now" onClick={() => syncM.mutate()} disabled={syncM.isPending || !hasToken}>
            {syncM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
            Sincronizar agora
          </Button>
        }
      />

      {syncResult && (
        <Card className={`mb-4 ${syncResult.ok ? "border-emerald-500/40 bg-emerald-500/5" : "border-destructive/40 bg-destructive/5"}`}>
          <CardContent className="flex flex-wrap items-center gap-4 p-4 text-xs">
            {syncResult.ok ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <XCircle className="h-4 w-4 text-destructive" />}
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
          sem libs nativas de crypto XML). O caminho suportado é gateway fiscal <strong>Focus NFe</strong>, que faz a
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

      <div className="grid gap-4 md:grid-cols-3">
        <StatusCard label="Ambiente" value={status?.environment ?? "—"} />
        <StatusCard label="Último teste"
          value={status?.lastTestAt ? new Date(status.lastTestAt).toLocaleString("pt-BR") : "—"}
          badge={status?.lastTestStatus === "ok" ? "OK" : status?.lastTestStatus === "error" ? "Erro" : undefined}
          badgeVariant={status?.lastTestStatus === "ok" ? "default" : "destructive"}
        />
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
          {cfgQ.data?.config?.last_test_detail && (
            <div className={`rounded border p-2 text-xs ${cfgQ.data.config.last_test_status === "ok" ? "border-emerald-500/40 bg-emerald-500/10" : "border-destructive/40 bg-destructive/10"}`}>
              {cfgQ.data.config.last_test_status === "ok" ? <CheckCircle2 className="mr-1 inline h-3 w-3" /> : <XCircle className="mr-1 inline h-3 w-3" />}
              {cfgQ.data.config.last_test_detail}
            </div>
          )}
        </CardContent>
      </Card>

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

      <Card className="mt-4">
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle className="text-base">Logs de teste de conexão</CardTitle>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "test", format: "csv" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "test", format: "json" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> JSON
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "failure", format: "csv" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> Falhas CSV
            </Button>
            <Button size="sm" variant="outline" onClick={() => exportM.mutate({ kind: "failure", format: "json" })} disabled={exportM.isPending}>
              <Download className="mr-1 h-3 w-3" /> Falhas JSON
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-2 md:grid-cols-[1fr_160px_160px_160px_auto]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                className="pl-7"
                placeholder="Buscar por endpoint, status, mensagem…"
                value={logSearch}
                onChange={(e) => { setLogSearch(e.target.value); setLogPage(1); }}
              />
            </div>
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
              <input type="checkbox" checked={logOnlyErr} onChange={(e) => { setLogOnlyErr(e.target.checked); setLogPage(1); }} />
              Só erros
            </label>
          </div>

          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ambiente</TableHead>
                <TableHead>Endpoint</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Latência</TableHead>
                <TableHead>Resposta</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {(logsQ.data?.items ?? []).length === 0 ? (
                <TableRow><TableCell colSpan={6} className="py-6 text-center text-sm text-muted-foreground">Nenhum registro para os filtros atuais.</TableCell></TableRow>
              ) : (logsQ.data!.items as any[]).map((l) => (
                <TableRow key={l.id}>
                  <TableCell className="text-xs text-muted-foreground">{new Date(l.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs"><Badge variant="outline">{l.environment}</Badge></TableCell>
                  <TableCell className="font-mono text-xs">{l.endpoint}</TableCell>
                  <TableCell>
                    <Badge className={l.ok ? "bg-emerald-500/15 text-emerald-600" : "bg-destructive/15 text-destructive"}>
                      {l.ok ? "OK" : (l.status_code ?? "erro")}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{l.latency_ms ? `${l.latency_ms}ms` : "—"}</TableCell>
                  <TableCell className="max-w-[380px] truncate text-xs text-muted-foreground" title={l.detail ?? ""}>{l.detail ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
            <span>
              {logsQ.data ? `${logsQ.data.total} registros · página ${logsQ.data.page}/${logsQ.data.totalPages}` : "—"}
            </span>
            <div className="flex gap-2">
              <Button size="sm" variant="outline" disabled={logPage <= 1} onClick={() => setLogPage((p) => Math.max(1, p - 1))}>Anterior</Button>
              <Button size="sm" variant="outline"
                disabled={!logsQ.data || logPage >= (logsQ.data.totalPages ?? 1)}
                onClick={() => setLogPage((p) => p + 1)}>Próxima</Button>
            </div>
          </div>
        </CardContent>
      </Card>


      <Card className="mt-4">
        <CardHeader><CardTitle className="text-base">Documentos recentes</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Ref</TableHead>
                <TableHead>Tipo</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Número/Série</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>Data</TableHead>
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

import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Loader2, ExternalLink, CheckCircle2, XCircle, RefreshCw } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import {
  getFiscalConfig, saveFiscalConfig, testFiscalConnection,
  listFiscalDocuments, getFiscalSyncStatus,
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

  const cfgQ = useQuery({ queryKey: ["fiscal-cfg"], queryFn: () => getCfg(), enabled: allowed });
  const docsQ = useQuery({ queryKey: ["fiscal-docs"], queryFn: () => listDocs({ data: { limit: 50 } }), enabled: allowed });
  const statusQ = useQuery({ queryKey: ["fiscal-status"], queryFn: () => getStatus(), enabled: allowed, refetchInterval: 30_000 });

  const [form, setForm] = useState({
    environment: "homologacao" as "homologacao" | "producao",
    cnpj: "", razao_social: "",
    certificate_uploaded: false,
    certificate_expires_at: "",
  });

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
      else toast.error(`Falha: ${r.detail}`);
      qc.invalidateQueries({ queryKey: ["fiscal-cfg"] });
      qc.invalidateQueries({ queryKey: ["fiscal-status"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  if (loading || !allowed) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const hasToken = cfgQ.data?.hasToken;
  const status = statusQ.data;

  return (
    <div>
      <PageHeader title="Fiscal / SEFAZ" description="Integração Focus NFe — configuração, teste e sincronização." />

      {!hasToken && (
        <Card className="mb-4 border-yellow-500/40 bg-yellow-500/5">
          <CardContent className="p-4 text-sm">
            <strong>FOCUS_NFE_TOKEN não configurado.</strong> Obtenha o token no painel Focus NFe → Configurações → Token de acesso, e cadastre nos <em>Secrets</em> do Lovable Cloud (nome: <code>FOCUS_NFE_TOKEN</code>).{" "}
            <a className="text-primary underline" href="https://focusnfe.com.br/doc/" target="_blank" rel="noreferrer">
              Ver documentação <ExternalLink className="inline h-3 w-3" />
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
          <div className="rounded border border-border/60 bg-muted/30 p-3 text-xs text-muted-foreground">
            <strong>Certificado digital:</strong> o Focus NFe hospeda o arquivo A1 (PKCS#12). Faça upload no painel deles (Empresas → Editar → Certificado), depois marque acima e informe a validade para receber alertas de expiração.
          </div>
          <div className="flex gap-2">
            <Button onClick={() => saveM.mutate({
              ...form,
              cnpj: form.cnpj || null,
              razao_social: form.razao_social || null,
              certificate_expires_at: form.certificate_expires_at ? new Date(form.certificate_expires_at).toISOString() : null,
            })} disabled={saveM.isPending}>Salvar</Button>
            <Button variant="outline" onClick={() => testM.mutate()} disabled={testM.isPending || !hasToken}>
              {testM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
              Testar conexão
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

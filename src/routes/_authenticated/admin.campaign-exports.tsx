/**
 * MÓDULO INDEPENDENTE — Admin: exportação assíncrona de campanhas.
 * Enfileira o job, processa em background e entrega link assinado ao ficar
 * pronto (com SHA-256 e expiração).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Loader2, RefreshCw, Play, Link2 } from "lucide-react";
import { toast } from "sonner";
import { useRequireRole } from "@/lib/require-role";
import { TRAFFIC_SOURCES } from "@/lib/event-engine";
import {
  createCampaignExportJob,
  processCampaignExportJob,
  listCampaignExportJobs,
  signCampaignExportLink,
  type CampaignExportJobRow,
} from "@/lib/campaign-export-jobs.functions";

export const Route = createFileRoute("/_authenticated/admin/campaign-exports")({
  head: () => ({
    meta: [
      { title: "Exportações de campanha — Admin NerTracker" },
      { name: "description", content: "Exportação assíncrona CSV/JSON das métricas de campanha com link assinado." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: CampaignExportsPage,
});

function statusBadge(s: string) {
  if (s === "ready") return "secondary" as const;
  if (s === "error" || s === "expired") return "destructive" as const;
  return "outline" as const;
}

function CampaignExportsPage() {
  const { allowed, loading } = useRequireRole("admin");
  const createJob = useServerFn(createCampaignExportJob);
  const processJob = useServerFn(processCampaignExportJob);
  const listJobs = useServerFn(listCampaignExportJobs);
  const signLink = useServerFn(signCampaignExportLink);

  const [jobs, setJobs] = useState<CampaignExportJobRow[]>([]);
  const [format, setFormat] = useState<"csv" | "json">("csv");
  const [scope, setScope] = useState<"aggregate" | "daily">("aggregate");
  const [days, setDays] = useState(30);
  const [source, setSource] = useState("");
  const [campaign, setCampaign] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const res = await listJobs({ data: { limit: 15 } });
    if (res.error) toast.error(res.error);
    setJobs(res.jobs);
  }, [listJobs]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  const enqueue = async () => {
    setBusy(true);
    try {
      const created = await createJob({
        data: {
          format,
          filters: {
            days,
            scope,
            source: source || undefined,
            campaign: campaign.trim() || undefined,
          },
        },
      });
      if (created.error || !created.jobId) {
        toast.error(created.error ?? "falha ao criar job");
        return;
      }
      toast.info("Job enfileirado — gerando arquivo…");
      await load();
      const done = await processJob({ data: { jobId: created.jobId } });
      if (done.error) toast.error(done.error);
      else toast.success("Exportação pronta para download.");
      await load();
    } finally {
      setBusy(false);
    }
  };

  const download = async (jobId: string) => {
    const res = await signLink({ data: { jobId } });
    if (res.error || !res.url) {
      toast.error(res.error ?? "não foi possível gerar o link");
      return;
    }
    window.open(res.url, "_blank", "noopener");
  };

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Exportações assíncronas"
        description="Gera CSV/JSON das métricas de campanha em background e disponibiliza um link assinado com expiração e hash SHA-256."
      />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Nova exportação</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-end gap-3">
          <div className="space-y-1">
            <Label htmlFor="days">Período (dias)</Label>
            <Input
              id="days"
              type="number"
              min={1}
              max={180}
              className="w-24"
              value={days}
              onChange={(e) => setDays(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
            />
          </div>
          <div className="space-y-1">
            <Label htmlFor="fmt">Formato</Label>
            <select
              id="fmt"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={format}
              onChange={(e) => setFormat(e.target.value as "csv" | "json")}
            >
              <option value="csv">CSV</option>
              <option value="json">JSON</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="scope">Escopo</Label>
            <select
              id="scope"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={scope}
              onChange={(e) => setScope(e.target.value as "aggregate" | "daily")}
            >
              <option value="aggregate">Agregado por campanha</option>
              <option value="daily">Linha diária</option>
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="src">Origem</Label>
            <select
              id="src"
              className="h-9 rounded-md border bg-background px-2 text-sm"
              value={source}
              onChange={(e) => setSource(e.target.value)}
            >
              <option value="">Todas</option>
              {TRAFFIC_SOURCES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="camp">Campanha</Label>
            <Input id="camp" value={campaign} onChange={(e) => setCampaign(e.target.value)} placeholder="black-friday" />
          </div>
          <Button onClick={() => void enqueue()} disabled={busy}>
            {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Play className="mr-2 h-4 w-4" />}
            Gerar em background
          </Button>
          <Button variant="outline" onClick={() => void load()} disabled={busy}>
            <RefreshCw className="mr-2 h-4 w-4" /> Atualizar
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Jobs recentes</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Criado</TableHead>
                <TableHead>Formato</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Linhas</TableHead>
                <TableHead className="text-right">Tamanho</TableHead>
                <TableHead>SHA-256</TableHead>
                <TableHead className="text-right">Download</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.length === 0 && (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhuma exportação gerada ainda.
                  </TableCell>
                </TableRow>
              )}
              {jobs.map((j) => (
                <TableRow key={j.id}>
                  <TableCell className="text-xs">{new Date(j.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="uppercase text-xs">{j.format}</TableCell>
                  <TableCell>
                    <Badge variant={statusBadge(j.status)}>{j.status}</Badge>
                    {j.error && <span className="ml-2 text-xs text-destructive">{j.error}</span>}
                  </TableCell>
                  <TableCell className="text-right">{j.rows_count}</TableCell>
                  <TableCell className="text-right">{(j.bytes_count / 1024).toFixed(1)} KB</TableCell>
                  <TableCell className="max-w-[160px] truncate font-mono text-[10px]" title={j.sha256 ?? ""}>
                    {j.sha256 ?? "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={j.status !== "ready"}
                      onClick={() => void download(j.id)}
                    >
                      <Link2 className="mr-2 h-4 w-4" /> Link
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

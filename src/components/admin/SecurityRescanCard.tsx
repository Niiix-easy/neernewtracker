/**
 * MÓDULO INDEPENDENTE — Re-scan de segurança sob demanda + lista de achados
 * restantes (internal_id + severidade), aceite "intencional" com rationale e
 * exportação CSV/JSON filtrada por internal_ids.
 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Download, FileJson, RefreshCw, ShieldCheck, ShieldX } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  buildScanCsv,
  buildScanJson,
  downloadTextFile,
  filterByInternalIds,
  parseInternalIds,
  remainingFindings,
  scanFilename,
  severityCounts,
  type ScanFindingView,
} from "@/lib/security-scan-view";
import {
  acceptSecurityFinding,
  listScanFindings,
  logSecurityExport,
  revokeSecurityAcceptance,
  triggerSecurityRescan,
} from "@/lib/security-rescan.functions";

const sevVariant = (sev: string) =>
  sev === "critical" || sev === "error" ? "destructive" : sev === "warn" ? "default" : "secondary";

export function SecurityRescanCard({ enabled }: { enabled: boolean }) {
  const listFn = useServerFn(listScanFindings);
  const rescanFn = useServerFn(triggerSecurityRescan);
  const acceptFn = useServerFn(acceptSecurityFinding);
  const revokeFn = useServerFn(revokeSecurityAcceptance);
  const logExport = useServerFn(logSecurityExport);

  const [filter, setFilter] = useState("");
  const [onlyRemaining, setOnlyRemaining] = useState(false);
  const [busy, setBusy] = useState(false);
  const [correlationId, setCorrelationId] = useState<string | null>(null);
  const [target, setTarget] = useState<ScanFindingView | null>(null);
  const [rationale, setRationale] = useState("");

  const query = useQuery({
    queryKey: ["admin", "security-scan-findings"],
    queryFn: () => listFn(),
    enabled,
  });

  const all = (query.data?.findings ?? []) as ScanFindingView[];
  const ids = useMemo(() => parseInternalIds(filter), [filter]);
  const rows = useMemo(() => {
    const base = filterByInternalIds(all, ids);
    return onlyRemaining ? remainingFindings(base) : base;
  }, [all, ids, onlyRemaining]);
  const counts = severityCounts(rows);

  const rescan = async () => {
    setBusy(true);
    try {
      const res = await rescanFn({ data: {} });
      setCorrelationId(res.correlationId);
      await query.refetch();
      toast.success(`Re-scan executado — ${res.remaining} achado(s) restante(s).`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao reexecutar o scan.");
    } finally {
      setBusy(false);
    }
  };

  const exportCsv = async () => {
    const name = scanFilename("csv");
    downloadTextFile(name, buildScanCsv(rows), "text/csv;charset=utf-8");
    await logExport({
      data: { action: "scan_exported", format: "csv", internal_ids: rows.map((r) => r.internal_id), file_name: name },
    }).catch(() => undefined);
    toast.success(`CSV gerado (${rows.length} achado(s)).`);
  };

  const exportJson = async () => {
    const name = scanFilename("json");
    const payload = buildScanJson({ views: rows, correlationId, filter: ids });
    downloadTextFile(name, JSON.stringify(payload, null, 2), "application/json");
    await logExport({
      data: { action: "scan_exported", format: "json", internal_ids: rows.map((r) => r.internal_id), file_name: name },
    }).catch(() => undefined);
    toast.success(`JSON gerado (${rows.length} achado(s)).`);
  };

  const confirmAccept = async () => {
    if (!target) return;
    if (rationale.trim().length < 20) {
      toast.error("O rationale precisa ter pelo menos 20 caracteres.");
      return;
    }
    setBusy(true);
    try {
      const res = await acceptFn({
        data: {
          scanner_name: target.scanner_name,
          internal_id: target.internal_id,
          finding_name: target.finding_name,
          severity: target.severity,
          rationale: rationale.trim(),
        },
      });
      toast.success(`Aceito como intencional (${res.correlationId}).`);
      setTarget(null);
      setRationale("");
      await query.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao registrar o aceite.");
    } finally {
      setBusy(false);
    }
  };

  const revoke = async (f: ScanFindingView) => {
    setBusy(true);
    try {
      await revokeFn({
        data: {
          scanner_name: f.scanner_name,
          internal_id: f.internal_id,
          rationale: "Aceite revogado pelo administrador no painel.",
        },
      });
      toast.success("Aceite revogado.");
      await query.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao revogar.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <RefreshCw className="h-4 w-4" /> Security scan — achados atuais
        </CardTitle>
        <CardDescription>
          Reexecute o scan, revise os internal_ids restantes com severidade e marque os que são
          intencionais/aceitos (exige rationale, registra quem e quando).
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <Button size="sm" disabled={busy} onClick={() => void rescan()}>
            <RefreshCw className="mr-1 h-3.5 w-3.5" /> Reexecutar security scan
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void query.refetch()}>
            Atualizar lista
          </Button>
          <div className="min-w-[220px] flex-1 space-y-1">
            <Label className="text-xs">Filtrar por internal_ids</Label>
            <Input
              placeholder="id_um, id_dois"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
            />
          </div>
          <Button
            size="sm"
            variant={onlyRemaining ? "default" : "outline"}
            onClick={() => setOnlyRemaining((v) => !v)}
          >
            Só restantes
          </Button>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => void exportCsv()}>
            <Download className="mr-1 h-3.5 w-3.5" /> CSV
          </Button>
          <Button size="sm" variant="outline" disabled={!rows.length} onClick={() => void exportJson()}>
            <FileJson className="mr-1 h-3.5 w-3.5" /> JSON
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="secondary">{rows.length} achado(s)</Badge>
          <Badge variant="outline">{remainingFindings(rows).length} restante(s)</Badge>
          {Object.entries(counts).map(([k, v]) => (
            <Badge key={k} variant={sevVariant(k)} className="text-[10px]">
              {k}: {v}
            </Badge>
          ))}
          {correlationId && (
            <span className="font-mono text-[11px] text-muted-foreground">{correlationId}</span>
          )}
        </div>

        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>internal_id</TableHead>
                <TableHead>Severidade</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Aceite</TableHead>
                <TableHead>Atualizado</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((f) => (
                <TableRow key={`${f.scanner_name}:${f.internal_id}`}>
                  <TableCell className="font-mono text-xs">{f.internal_id}</TableCell>
                  <TableCell>
                    <Badge variant={sevVariant(f.severity)} className="text-[10px]">
                      {f.severity}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs">{f.status}</TableCell>
                  <TableCell className="max-w-[280px] text-xs text-muted-foreground">
                    {f.accepted ? (
                      <span title={f.accepted_rationale}>
                        intencional ·{" "}
                        {f.accepted_at ? new Date(f.accepted_at).toLocaleString("pt-BR") : "—"}
                      </span>
                    ) : (
                      "—"
                    )}
                  </TableCell>
                  <TableCell className="text-xs">
                    {f.handled_at ? new Date(f.handled_at).toLocaleString("pt-BR") : "—"}
                  </TableCell>
                  <TableCell className="text-right">
                    {f.accepted ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy}
                        onClick={() => void revoke(f)}
                      >
                        <ShieldX className="mr-1 h-3.5 w-3.5" /> Revogar
                      </Button>
                    ) : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setTarget(f);
                          setRationale("");
                        }}
                      >
                        <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Aceitar
                      </Button>
                    )}
                  </TableCell>
                </TableRow>
              ))}
              {!rows.length && (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum achado para os filtros atuais.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </div>
      </CardContent>

      <Dialog open={!!target} onOpenChange={(o) => !o && setTarget(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Marcar como intencional/aceito</DialogTitle>
            <DialogDescription>
              {target?.internal_id} — o rationale é obrigatório e o aceite fica registrado com autor
              e data.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            rows={4}
            placeholder="Explique por que o achado não se aplica (mínimo de 20 caracteres)."
            value={rationale}
            onChange={(e) => setRationale(e.target.value)}
          />
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTarget(null)}>
              Cancelar
            </Button>
            <Button disabled={busy} onClick={() => void confirmAccept()}>
              Confirmar aceite
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}

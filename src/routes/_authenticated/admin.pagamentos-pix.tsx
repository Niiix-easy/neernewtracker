import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  adminListPixRequests, adminDecidePixRequest,
} from "@/lib/pix-payments.functions";
import { PixEventsTimeline } from "@/components/pix/pix-events-timeline";

export const Route = createFileRoute("/_authenticated/admin/pagamentos-pix")({
  head: () => ({ meta: [{ title: "Aprovação PIX — Admin" }] }),
  component: AdminPixPage,
});

const fmtBRL = (c: number) => (c / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

const STATUSES = ["pending", "approved", "rejected", "canceled", "all"] as const;

function AdminPixPage() {
  const listFn = useServerFn(adminListPixRequests);
  const decideFn = useServerFn(adminDecidePixRequest);
  const qc = useQueryClient();
  const [status, setStatus] = useState<(typeof STATUSES)[number]>("pending");

  const { data, isLoading } = useQuery({
    queryKey: ["admin-pix", status],
    queryFn: () => listFn({ data: { status, limit: 200 } }),
    refetchInterval: 20_000,
  });

  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<any | null>(null);
  const [note, setNote] = useState("");
  const [durationDays, setDurationDays] = useState(30);

  const decide = useMutation({
    mutationFn: (decision: "approve" | "reject") =>
      decideFn({ data: { id: current.id, decision, note: note.trim() || undefined, durationDays } }),
    onSuccess: (res) => {
      toast.success(res.status === "approved" ? "Assinatura ativada" : "Solicitação recusada");
      setOpen(false);
      setNote("");
      qc.invalidateQueries({ queryKey: ["admin-pix"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  function openDialog(r: any) {
    setCurrent(r);
    setNote("");
    setDurationDays(30);
    setOpen(true);
  }

  return (
    <div>
      <PageHeader title="Pagamentos PIX" description="Aprove ou recuse solicitações manuais de PIX." />

      <Card className="mb-4">
        <CardContent className="flex flex-wrap gap-2 p-4">
          {STATUSES.map((s) => (
            <Button
              key={s}
              size="sm"
              variant={status === s ? "default" : "outline"}
              onClick={() => setStatus(s)}
            >
              {s}
            </Button>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Data</TableHead>
                <TableHead>Usuário</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead className="text-right">Valor</TableHead>
                <TableHead>txid / pagador</TableHead>
                <TableHead>Comprovante</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ação</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {isLoading && (
                <TableRow><TableCell colSpan={8} className="p-6 text-center text-sm text-muted-foreground">Carregando…</TableCell></TableRow>
              )}
              {!isLoading && (data ?? []).length === 0 && (
                <TableRow><TableCell colSpan={8} className="p-6 text-center text-sm text-muted-foreground">Nenhuma solicitação.</TableCell></TableRow>
              )}
              {(data ?? []).map((r: any) => (
                <TableRow key={r.id}>
                  <TableCell className="text-xs">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-xs font-mono">{r.user_id.slice(0, 8)}…</TableCell>
                  <TableCell>{r.plan_slug}</TableCell>
                  <TableCell className="text-right">{fmtBRL(r.amount_cents)}</TableCell>
                  <TableCell className="text-xs">
                    {r.txid && <div className="font-mono">{r.txid}</div>}
                    {r.payer_name && <div>{r.payer_name}</div>}
                  </TableCell>
                  <TableCell className="text-xs">
                    {r.comprovante_url ? (
                      <a href={r.comprovante_url} target="_blank" rel="noreferrer noopener" className="text-primary underline">
                        abrir
                      </a>
                    ) : "—"}
                  </TableCell>
                  <TableCell><Badge variant="outline">{r.status}</Badge></TableCell>
                  <TableCell className="text-right">
                    {r.status === "pending" ? (
                      <Button size="sm" onClick={() => openDialog(r)}>Analisar</Button>
                    ) : (
                      <span className="text-xs text-muted-foreground">
                        {r.decided_at ? new Date(r.decided_at).toLocaleString("pt-BR") : "—"}
                      </span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Analisar solicitação PIX</DialogTitle>
          </DialogHeader>
          {current && (
            <div className="space-y-3 text-sm">
              <div className="rounded-md bg-muted p-3 space-y-1">
                <div><span className="text-muted-foreground">Plano:</span> {current.plan_slug}</div>
                <div><span className="text-muted-foreground">Valor:</span> {fmtBRL(current.amount_cents)}</div>
                <div><span className="text-muted-foreground">User:</span> <span className="font-mono">{current.user_id}</span></div>
                {current.txid && <div><span className="text-muted-foreground">txid:</span> <span className="font-mono">{current.txid}</span></div>}
                {current.correlation_id && <div className="text-xs"><span className="text-muted-foreground">corr:</span> <span className="font-mono">{current.correlation_id}</span></div>}
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Duração da assinatura (dias)</label>
                <Input
                  type="number" min={1} max={3650}
                  value={durationDays}
                  onChange={(e) => setDurationDays(Math.max(1, Math.min(3650, Number(e.target.value) || 30)))}
                />
              </div>
              <div>
                <label className="text-xs text-muted-foreground">Nota (opcional, visível ao usuário)</label>
                <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} maxLength={1000} />
              </div>
              <div className="border-t pt-3">
                <div className="text-xs font-medium text-muted-foreground mb-2">Histórico de eventos</div>
                <PixEventsTimeline requestId={current.id} scope="admin" refetchInterval={false} />
              </div>
            </div>
          )}
          <DialogFooter>
            <Button variant="outline" onClick={() => decide.mutate("reject")} disabled={decide.isPending}>
              Recusar
            </Button>
            <Button onClick={() => decide.mutate("approve")} disabled={decide.isPending}>
              Aprovar e ativar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

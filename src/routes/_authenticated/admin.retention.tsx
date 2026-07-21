import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Loader2, PlayCircle } from "lucide-react";
import { useRequireRole } from "@/lib/require-role";
import { getRetentionSettings, saveRetentionSettings, runRetentionNow } from "@/lib/retention.functions";

export const Route = createFileRoute("/_authenticated/admin/retention")({
  head: () => ({ meta: [{ title: "Retenção — Admin" }, { name: "robots", content: "noindex" }] }),
  component: RetentionPage,
});

function RetentionPage() {
  const { allowed, loading } = useRequireRole("admin");
  const qc = useQueryClient();
  const getS = useServerFn(getRetentionSettings);
  const saveS = useServerFn(saveRetentionSettings);
  const runS = useServerFn(runRetentionNow);
  const q = useQuery({ queryKey: ["retention"], queryFn: () => getS(), enabled: allowed });

  const [form, setForm] = useState({
    delivery_attempts_days: 60, audit_days: 180,
    export_jobs_days: 14, fiscal_documents_days: 365, enabled: true,
  });

  useEffect(() => {
    const d: any = q.data;
    if (d) setForm({
      delivery_attempts_days: d.delivery_attempts_days,
      audit_days: d.audit_days,
      export_jobs_days: d.export_jobs_days,
      fiscal_documents_days: d.fiscal_documents_days,
      enabled: d.enabled,
    });
  }, [q.data]);

  const saveM = useMutation({
    mutationFn: (d: any) => saveS({ data: d }),
    onSuccess: () => { toast.success("Configuração salva."); qc.invalidateQueries({ queryKey: ["retention"] }); },
    onError: (e: any) => toast.error(e.message),
  });
  const runM = useMutation({
    mutationFn: () => runS(),
    onSuccess: (r: any) => {
      const parts = Object.entries(r).map(([k, v]) => `${k}: ${v}`).join(" · ");
      toast.success(`Cleanup executado — ${parts}`);
      qc.invalidateQueries({ queryKey: ["retention"] });
    },
    onError: (e: any) => toast.error(e.message),
  });

  if (loading || !allowed) return <div className="flex min-h-[40vh] items-center justify-center"><Loader2 className="h-6 w-6 animate-spin text-muted-foreground" /></div>;

  const lastRun: any = q.data?.last_run_at;
  const summary: any = q.data?.last_run_summary;

  return (
    <div>
      <PageHeader title="Retenção e limpeza" description="Períodos automáticos para tentativas, auditoria, export jobs e documentos fiscais." />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center justify-between text-base">
            <span>Configuração</span>
            <div className="flex items-center gap-2 text-xs">
              <Label htmlFor="ret-enabled">Cleanup automático</Label>
              <Switch id="ret-enabled" checked={form.enabled} onCheckedChange={(v) => setForm({ ...form, enabled: v })} />
            </div>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Tentativas de entrega (dias)" hint="Só remove tentativas em ok/failed/canceled."
              value={form.delivery_attempts_days} min={7} max={730}
              onChange={(n) => setForm({ ...form, delivery_attempts_days: n })} />
            <Field label="Auditoria admin (dias)" hint="admin_sensitive_audit."
              value={form.audit_days} min={30} max={1095}
              onChange={(n) => setForm({ ...form, audit_days: n })} />
            <Field label="Export jobs (dias)" hint="Só remove jobs done/error/canceled."
              value={form.export_jobs_days} min={1} max={180}
              onChange={(n) => setForm({ ...form, export_jobs_days: n })} />
            <Field label="Documentos fiscais (dias)" hint="fiscal_documents."
              value={form.fiscal_documents_days} min={30} max={1825}
              onChange={(n) => setForm({ ...form, fiscal_documents_days: n })} />
          </div>

          <div className="flex gap-2">
            <Button onClick={() => saveM.mutate(form)} disabled={saveM.isPending}>Salvar</Button>
            <Button variant="outline" onClick={() => runM.mutate()} disabled={runM.isPending}>
              {runM.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <PlayCircle className="mr-2 h-4 w-4" />}
              Executar limpeza agora
            </Button>
          </div>

          {lastRun && (
            <div className="rounded border border-border/60 bg-muted/30 p-3 text-xs">
              <div className="font-medium">Última execução: {new Date(lastRun).toLocaleString("pt-BR")}</div>
              {summary && (
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  {Object.entries(summary).map(([k, v]) => (
                    <div key={k}><span className="text-muted-foreground">{k}:</span> <strong>{String(v)}</strong></div>
                  ))}
                </div>
              )}
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            O cron <code>/api/public/hooks/retention-cleanup</code> executa diariamente quando ativado.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

function Field({ label, hint, value, min, max, onChange }: { label: string; hint?: string; value: number; min: number; max: number; onChange: (n: number) => void }) {
  return (
    <div>
      <Label>{label}</Label>
      <Input type="number" min={min} max={max} value={value} onChange={(e) => onChange(Number(e.target.value))} />
      {hint && <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p>}
    </div>
  );
}

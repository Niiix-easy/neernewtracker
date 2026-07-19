import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useRequireRole } from "@/lib/require-role";
import {
  fetchWebhookSettings,
  updateWebhookSettings,
} from "@/lib/webhook-config.functions";

type Settings = Awaited<ReturnType<typeof fetchWebhookSettings>>;

export const Route = createFileRoute("/_authenticated/admin/webhook-settings")({
  component: Page,
  head: () => ({
    meta: [
      { title: "Configurações de Webhooks · Admin · NeerTracker" },
      { name: "description", content: "Ajuste TTL de idempotência, janela e teto de rate limit sem tocar em variáveis de ambiente." },
    ],
  }),
});

function Page() {
  const allowed = useRequireRole("admin");
  const [s, setS] = useState<Settings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!allowed) return;
    fetchWebhookSettings().then(setS).catch((e) => toast.error("Falha ao carregar", { description: (e as Error).message }));
  }, [allowed]);

  if (!allowed || !s) return null;

  const update = (patch: Partial<Settings>) => setS({ ...s, ...patch });

  const save = async () => {
    setSaving(true);
    try {
      const res = await updateWebhookSettings({ data: s });
      setS(res);
      toast.success("Configurações salvas");
    } catch (e) {
      toast.error("Falha ao salvar", { description: (e as Error).message });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        title="Configurações de Webhooks"
        description="Ajuste dinamicamente sem redeploy. As mudanças propagam em até 30s por worker."
      />

      <Card>
        <CardHeader><CardTitle>Rate Limit</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label>Teto por (provider, IP) por janela</Label>
            <Input type="number" min={1} max={10000} value={s.rateMax}
              onChange={(e) => update({ rateMax: Number(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label>Janela do rate limit (ms)</Label>
            <Input type="number" min={1000} max={3600000} step={1000} value={s.rateWindowMs}
              onChange={(e) => update({ rateWindowMs: Number(e.target.value) })} />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Idempotência</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label>TTL de idempotência (ms) — padrão 24h</Label>
            <Input type="number" min={60000} step={60000} value={s.idempotencyTtlMs}
              onChange={(e) => update({ idempotencyTtlMs: Number(e.target.value) })} />
            <p className="text-xs text-muted-foreground">
              {Math.round(s.idempotencyTtlMs / 3_600_000)}h
            </p>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader><CardTitle>Alertas</CardTitle></CardHeader>
        <CardContent className="grid gap-4 md:grid-cols-3">
          <div className="space-y-1">
            <Label>Limiar HMAC inválido</Label>
            <Input type="number" min={1} max={1000} value={s.hmacAlertThreshold}
              onChange={(e) => update({ hmacAlertThreshold: Number(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label>Janela de alerta (min)</Label>
            <Input type="number" min={1} max={1440} value={s.hmacAlertWindowMin}
              onChange={(e) => update({ hmacAlertWindowMin: Number(e.target.value) })} />
          </div>
          <div className="space-y-1">
            <Label>Limiar erro de persistência</Label>
            <Input type="number" min={1} max={1000} value={s.persistErrorAlertThreshold}
              onChange={(e) => update({ persistErrorAlertThreshold: Number(e.target.value) })} />
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={save} disabled={saving}>{saving ? "Salvando…" : "Salvar configurações"}</Button>
      </div>
    </div>
  );
}

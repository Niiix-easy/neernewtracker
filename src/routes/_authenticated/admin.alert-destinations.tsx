import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Save, Trash2, Bell } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { useRequireRole } from "@/lib/require-role";
import {
  listAlertDestinations,
  upsertAlertDestination,
  deleteAlertDestination,
} from "@/lib/alert-destinations.functions";

export const Route = createFileRoute("/_authenticated/admin/alert-destinations")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Destinos de alerta — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

type Row = {
  id?: string;
  integration_key: string;
  slack_webhook_url: string | null;
  email_to: string | null;
  min_severity: "info" | "warn" | "error" | "critical";
  cooldown_minutes: number;
  enabled: boolean;
};

const EMPTY: Row = {
  integration_key: "",
  slack_webhook_url: "",
  email_to: "",
  min_severity: "warn",
  cooldown_minutes: 15,
  enabled: true,
};

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState<Row>(EMPTY);

  async function load() {
    try {
      const data = await listAlertDestinations();
      setRows(data as Row[]);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar");
    }
  }

  useEffect(() => { if (allowed) void load(); }, [allowed]);

  async function save(row: Row) {
    if (!row.integration_key.trim()) {
      toast.error("Informe a chave da integração.");
      return;
    }
    setBusy(true);
    try {
      await upsertAlertDestination({
        data: {
          integrationKey: row.integration_key.trim(),
          slackWebhookUrl: row.slack_webhook_url || "",
          emailTo: row.email_to || "",
          minSeverity: row.min_severity,
          cooldownMinutes: row.cooldown_minutes,
          enabled: row.enabled,
        },
      });
      toast.success("Destino salvo.");
      setDraft(EMPTY);
      await load();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar");
    } finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (!confirm("Remover este destino?")) return;
    try {
      await deleteAlertDestination({ data: { id } });
      toast.success("Removido.");
      await load();
    } catch (e) { toast.error(e instanceof Error ? e.message : "Falha"); }
  }

  if (loading || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Destinos de alerta"
        description="Configure Slack, e-mail, severidade mínima e cooldown por integração."
      />

      <Card className="mb-6">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Plus className="h-4 w-4" /> Novo destino
          </CardTitle>
        </CardHeader>
        <CardContent>
          <RowForm value={draft} onChange={setDraft} onSave={() => save(draft)} busy={busy} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Bell className="h-4 w-4" /> Destinos configurados ({rows.length})
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {rows.length === 0 && (
            <p className="text-sm text-muted-foreground">
              Nenhum destino cadastrado. Use o formulário acima para adicionar.
            </p>
          )}
          {rows.map((r, i) => (
            <div key={r.id ?? i} className="rounded-md border p-3">
              <RowForm
                value={r}
                onChange={(v) => setRows((xs) => xs.map((x, j) => (j === i ? v : x)))}
                onSave={() => save(rows[i])}
                onDelete={r.id ? () => remove(r.id!) : undefined}
                busy={busy}
              />
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

function RowForm({
  value, onChange, onSave, onDelete, busy,
}: {
  value: Row;
  onChange: (v: Row) => void;
  onSave: () => void;
  onDelete?: () => void;
  busy: boolean;
}) {
  return (
    <div className="grid gap-3 md:grid-cols-6">
      <div className="md:col-span-2">
        <Label>Integração</Label>
        <Input
          placeholder="stripe_webhook"
          value={value.integration_key}
          onChange={(e) => onChange({ ...value, integration_key: e.target.value })}
        />
      </div>
      <div className="md:col-span-2">
        <Label>Slack webhook URL</Label>
        <Input
          placeholder="https://hooks.slack.com/..."
          value={value.slack_webhook_url ?? ""}
          onChange={(e) => onChange({ ...value, slack_webhook_url: e.target.value })}
        />
      </div>
      <div className="md:col-span-2">
        <Label>E-mail</Label>
        <Input
          placeholder="ops@empresa.com"
          value={value.email_to ?? ""}
          onChange={(e) => onChange({ ...value, email_to: e.target.value })}
        />
      </div>
      <div>
        <Label>Severidade mínima</Label>
        <Select
          value={value.min_severity}
          onValueChange={(v) => onChange({ ...value, min_severity: v as Row["min_severity"] })}
        >
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value="info">info</SelectItem>
            <SelectItem value="warn">warn</SelectItem>
            <SelectItem value="error">error</SelectItem>
            <SelectItem value="critical">critical</SelectItem>
          </SelectContent>
        </Select>
      </div>
      <div>
        <Label>Cooldown (min)</Label>
        <Input
          type="number" min={0} max={1440}
          value={value.cooldown_minutes}
          onChange={(e) => onChange({ ...value, cooldown_minutes: Number(e.target.value) || 0 })}
        />
      </div>
      <div className="flex items-end gap-2">
        <Switch checked={value.enabled} onCheckedChange={(c) => onChange({ ...value, enabled: c })} />
        <span className="text-xs text-muted-foreground">Ativo</span>
      </div>
      <div className="md:col-span-6 flex justify-end gap-2">
        {onDelete && (
          <Button size="sm" variant="outline" onClick={onDelete} disabled={busy}>
            <Trash2 className="h-3.5 w-3.5 mr-1" /> Remover
          </Button>
        )}
        <Button size="sm" onClick={onSave} disabled={busy}>
          {busy ? <Loader2 className="h-3.5 w-3.5 mr-1 animate-spin" /> : <Save className="h-3.5 w-3.5 mr-1" />}
          Salvar
        </Button>
      </div>
    </div>
  );
}

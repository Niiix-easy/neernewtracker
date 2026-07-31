/**
 * Retenção e expiração configurável da trilha de auditoria de segurança,
 * das entregas de notificação, dos exports e do histórico de scans.
 */
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Archive, Trash2 } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  DEFAULT_SECURITY_RETENTION,
  RETENTION_LIMITS,
  type SecurityRetentionConfig,
} from "@/lib/security-retention";
import {
  getSecurityRetention,
  purgeSecurityRetention,
  saveSecurityRetention,
} from "@/lib/security-extras.functions";

const FIELDS: Array<{ key: keyof Omit<SecurityRetentionConfig, "enabled">; label: string }> = [
  { key: "auditDays", label: "Trilha de auditoria (dias)" },
  { key: "deliveriesDays", label: "Entregas de notificação (dias)" },
  { key: "exportsDays", label: "Exports / audit log (dias)" },
  { key: "scanRunsDays", label: "Histórico de scans (dias)" },
];

type PreviewState = {
  summary: string;
  counts: { audit: number; deliveries: number; exports: number; scanRuns: number };
  cuts: Record<string, string>;
  at: string;
};

export function SecurityRetentionCard({ enabled }: { enabled: boolean }) {
  const getFn = useServerFn(getSecurityRetention);
  const saveFn = useServerFn(saveSecurityRetention);
  const purgeFn = useServerFn(purgeSecurityRetention);
  const [cfg, setCfg] = useState<SecurityRetentionConfig>(DEFAULT_SECURITY_RETENTION);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<PreviewState | null>(null);

  const q = useQuery({
    queryKey: ["admin", "security-retention"],
    queryFn: () => getFn({ data: {} }),
    enabled,
  });

  useEffect(() => {
    if (q.data?.config) setCfg(q.data.config as SecurityRetentionConfig);
  }, [q.data]);

  async function save() {
    setBusy(true);
    try {
      const res = await saveFn({ data: cfg });
      setCfg(res.config as SecurityRetentionConfig);
      setPreview(null);
      toast.success("Política de retenção salva.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao salvar.");
    } finally {
      setBusy(false);
    }
  }

  async function purge(dryRun: boolean) {
    setBusy(true);
    try {
      const res = await purgeFn({ data: { dryRun } });
      if (dryRun) {
        setPreview({
          summary: res.summary,
          counts: res.result as PreviewState["counts"],
          cuts: res.cuts as Record<string, string>,
          at: new Date().toISOString(),
        });
        toast.info("Prévia calculada — confirme para expurgar.");
      } else {
        setPreview(null);
        toast.success(res.summary);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha no expurgo.");
    } finally {
      setBusy(false);
    }
  }

  const totalToPurge = preview
    ? preview.counts.audit + preview.counts.deliveries + preview.counts.exports + preview.counts.scanRuns
    : 0;


  return (
    <Card data-testid="security-retention-card">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Archive className="h-4 w-4" /> Retenção e expiração
        </CardTitle>
        <CardDescription>
          Define por quanto tempo a trilha de auditoria, as entregas, os exports e o histórico de
          scans são mantidos. Registros mais antigos são expurgados para reduzir custo.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="flex items-center gap-3">
          <Switch
            id="retention-enabled"
            checked={cfg.enabled}
            onCheckedChange={(v) => setCfg((c) => ({ ...c, enabled: v }))}
          />
          <Label htmlFor="retention-enabled">Retenção ativa</Label>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          {FIELDS.map((f) => (
            <div key={f.key} className="space-y-1">
              <Label htmlFor={`ret-${f.key}`}>{f.label}</Label>
              <Input
                id={`ret-${f.key}`}
                type="number"
                min={RETENTION_LIMITS.min}
                max={RETENTION_LIMITS.max}
                value={cfg[f.key]}
                onChange={(e) => setCfg((c) => ({ ...c, [f.key]: Number(e.target.value) }))}
              />
            </div>
          ))}
        </div>

        {preview && (
          <div className="space-y-2 rounded-md border border-dashed p-3" data-testid="security-retention-preview">
            <p className="text-xs font-medium">
              Prévia do expurgo — {totalToPurge} registro(s) serão expirados. Nada foi apagado ainda.
            </p>
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <div>
                Auditoria: <strong>{preview.counts.audit}</strong> (antes de{" "}
                {new Date(preview.cuts.audit).toLocaleDateString("pt-BR")})
              </div>
              <div>
                Entregas: <strong>{preview.counts.deliveries}</strong> (antes de{" "}
                {new Date(preview.cuts.deliveries).toLocaleDateString("pt-BR")})
              </div>
              <div>
                Exports: <strong>{preview.counts.exports}</strong> (antes de{" "}
                {new Date(preview.cuts.exports).toLocaleDateString("pt-BR")})
              </div>
              <div>
                Scans: <strong>{preview.counts.scanRuns}</strong> (antes de{" "}
                {new Date(preview.cuts.scanRuns).toLocaleDateString("pt-BR")})
              </div>
            </div>
            <p className="text-xs text-muted-foreground">{preview.summary}</p>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button size="sm" disabled={!enabled || busy} onClick={() => void save()}>
            Salvar política
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={!enabled || busy}
            onClick={() => void purge(true)}
            data-testid="security-retention-preview-btn"
          >
            Simular expurgo
          </Button>
          <Button
            size="sm"
            variant="destructive"
            disabled={!enabled || busy || !preview}
            onClick={() => void purge(false)}
            data-testid="security-retention-purge"
            title={preview ? "Confirmar expurgo" : "Rode a simulação antes de confirmar"}
          >
            <Trash2 className="mr-1 h-4 w-4" />
            {preview ? `Confirmar expurgo (${totalToPurge})` : "Expurgar agora"}
          </Button>
        </div>

        </div>
      </CardContent>
    </Card>
  );
}

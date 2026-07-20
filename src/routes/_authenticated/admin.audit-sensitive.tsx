/**
 * /admin/audit-sensitive — auditoria de ações sensíveis com filtros
 * por integração, incidente, usuário e intervalo de datas.
 *
 * Persistido em localStorage por logSensitiveAction() enquanto
 * uma tabela dedicada não é criada no Cloud.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { Trash2, Search, X } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listSensitiveAudit, clearSensitiveAudit, type SensitiveAuditEntry } from "@/lib/admin-audit";

export const Route = createFileRoute("/_authenticated/admin/audit-sensitive")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Auditoria sensível — Admin" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const { allowed, loading } = useRequireRole("admin");
  const [entries, setEntries] = useState<SensitiveAuditEntry[]>([]);
  const [integration, setIntegration] = useState("");
  const [incident, setIncident] = useState("");
  const [userQ, setUserQ] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");

  useEffect(() => {
    if (allowed) setEntries(listSensitiveAudit());
  }, [allowed]);

  const filtered = useMemo(() => {
    const fromTs = from ? new Date(`${from}T00:00:00`).getTime() : null;
    const toTs = to ? new Date(`${to}T23:59:59.999`).getTime() : null;
    const iQ = integration.trim().toLowerCase();
    const incQ = incident.trim().toLowerCase();
    const uQ = userQ.trim().toLowerCase();
    return entries.filter((e) => {
      const t = new Date(e.createdAt).getTime();
      if (fromTs != null && t < fromTs) return false;
      if (toTs != null && t > toTs) return false;
      if (iQ && !(e.target ?? "").toLowerCase().includes(iQ)) return false;
      if (incQ && !(e.details ?? "").toLowerCase().includes(incQ)) return false;
      if (uQ) {
        const hay = `${e.actorEmail ?? ""} ${e.actorId ?? ""}`.toLowerCase();
        if (!hay.includes(uQ)) return false;
      }
      return true;
    });
  }, [entries, integration, incident, userQ, from, to]);

  const integrations = useMemo(
    () => Array.from(new Set(entries.map((e) => e.target).filter(Boolean))) as string[],
    [entries],
  );

  function clearFilters() {
    setIntegration(""); setIncident(""); setUserQ(""); setFrom(""); setTo("");
  }

  if (loading || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Auditoria de ações sensíveis"
        description="Cancelamentos, reenvios, exports (CSV/JSON) e acessos cross-user. Filtre por integração, incidente, usuário e período."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => { clearSensitiveAudit(); setEntries([]); }}
          >
            <Trash2 className="h-4 w-4 mr-2" /> Limpar tudo
          </Button>
        }
      />

      <Card className="mb-4">
        <CardContent className="grid gap-3 p-4 md:grid-cols-5">
          <div>
            <Label className="text-xs">Integração / alvo</Label>
            <Input
              value={integration}
              onChange={(e) => setIntegration(e.target.value)}
              placeholder="stripe_webhook, all, …"
              list="audit-integrations"
              data-testid="audit-filter-integration"
            />
            <datalist id="audit-integrations">
              {integrations.map((i) => <option key={i} value={i} />)}
            </datalist>
          </div>
          <div>
            <Label className="text-xs">Incidente (detalhes)</Label>
            <Input
              value={incident}
              onChange={(e) => setIncident(e.target.value)}
              placeholder="ex: início 2026-..., Stripe Webhook"
              data-testid="audit-filter-incident"
            />
          </div>
          <div>
            <Label className="text-xs">Usuário (email / id)</Label>
            <Input
              value={userQ}
              onChange={(e) => setUserQ(e.target.value)}
              placeholder="neersoftwarebr@…"
              data-testid="audit-filter-user"
            />
          </div>
          <div>
            <Label className="text-xs">De</Label>
            <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} data-testid="audit-filter-from" />
          </div>
          <div>
            <Label className="text-xs">Até</Label>
            <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} data-testid="audit-filter-to" />
          </div>
          <div className="md:col-span-5 flex items-center justify-between">
            <div className="text-xs text-muted-foreground flex items-center gap-2">
              <Search className="h-3 w-3" />
              {filtered.length} de {entries.length} registro(s)
            </div>
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              <X className="h-4 w-4 mr-1" /> Limpar filtros
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Executor</TableHead>
                <TableHead>Rota</TableHead>
                <TableHead>Integração / Alvo</TableHead>
                <TableHead>Detalhes (incidente)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-sm text-muted-foreground">Sem eventos registrados.</TableCell></TableRow>
              ) : filtered.map((e) => (
                <TableRow key={e.id} data-testid="audit-row">
                  <TableCell className="whitespace-nowrap text-xs">{new Date(e.createdAt).toLocaleString("pt-BR")}</TableCell>
                  <TableCell><Badge variant="outline">{e.action}</Badge></TableCell>
                  <TableCell className="text-xs" data-testid="audit-actor">{e.actorEmail ?? e.actorId ?? "—"}</TableCell>
                  <TableCell className="text-xs font-mono">{e.route}</TableCell>
                  <TableCell className="text-xs" data-testid="audit-target">{e.target ?? "—"}</TableCell>
                  <TableCell className="text-xs" data-testid="audit-details">{e.details ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

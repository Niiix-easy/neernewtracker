/**
 * Módulo 3 — Fraud Shield: bots, VPN/proxy, datacenter e navegação automatizada.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, RefreshCw, ShieldAlert } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listFraudStates, type FraudStateRow } from "@/lib/traffic-intel.functions";

export const Route = createFileRoute("/_authenticated/admin/fraud-shield")({
  head: () => ({
    meta: [
      { title: "Fraud Shield — Admin NerTracker" },
      { name: "description", content: "Blindagem contra bots, VPN, datacenter e navegação automatizada." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: FraudShieldPage,
});

const LEVELS = ["", "low", "medium", "high", "critical"];

function riskClass(level: string) {
  if (level === "critical" || level === "high") return "bg-destructive/15 text-destructive";
  if (level === "medium") return "bg-amber-500/15 text-amber-600";
  return "bg-primary/15 text-primary";
}

function FraudShieldPage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listFraudStates);
  const [rows, setRows] = useState<FraudStateRow[]>([]);
  const [level, setLevel] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await list({ data: { limit: 200, offset: 0, riskLevel: level || undefined } });
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [list, level]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  const bots = rows.filter((r) => r.is_bot).length;
  const dc = rows.filter((r) => r.is_datacenter).length;
  const auto = rows.filter((r) => r.is_automated).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Fraud Shield"
        description="Sinais de confiança por visitante: bots, VPN/proxy, datacenter e comportamento automatizado."
      />

      <div className="grid gap-3 sm:grid-cols-3">
        {[
          { label: "Bots detectados", v: bots },
          { label: "Datacenter/VPN", v: dc },
          { label: "Navegação automatizada", v: auto },
        ].map((c) => (
          <Card key={c.label}>
            <CardContent className="flex items-center gap-3 p-4">
              <ShieldAlert className="h-5 w-5 text-muted-foreground" />
              <div>
                <p className="text-xs text-muted-foreground">{c.label}</p>
                <p className="text-xl font-semibold">{c.v}</p>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={level}
          onChange={(e) => setLevel(e.target.value)}
        >
          {LEVELS.map((l) => (
            <option key={l} value={l}>
              {l === "" ? "Todos os riscos" : l}
            </option>
          ))}
        </select>
        <Button onClick={() => void load()} disabled={busy}>
          {busy ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <RefreshCw className="mr-2 h-4 w-4" />}
          Atualizar
        </Button>
      </div>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Visitante</TableHead>
                <TableHead>Risco</TableHead>
                <TableHead className="text-right">Confiança</TableHead>
                <TableHead>Sinais</TableHead>
                <TableHead className="text-right">Atualizado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum sinal de fraude registrado.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.visitor_id}>
                  <TableCell className="max-w-[220px] truncate font-mono text-xs">{r.visitor_id}</TableCell>
                  <TableCell>
                    <Badge className={riskClass(r.risk_level)}>{r.risk_level}</Badge>
                  </TableCell>
                  <TableCell className="text-right">{r.trust_score}</TableCell>
                  <TableCell className="text-xs">{(r.reasons ?? []).join(", ") || "—"}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(r.updated_at).toLocaleString("pt-BR")}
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

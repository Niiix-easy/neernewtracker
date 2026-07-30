/**
 * Módulo 4 — Visitor Score MVP (0–1000).
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Loader2, RefreshCw } from "lucide-react";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";
import { listVisitorScores, type VisitorScoreRow } from "@/lib/traffic-intel.functions";
import { SCORE_TIERS } from "@/lib/visitor-score";

export const Route = createFileRoute("/_authenticated/admin/visitor-scores")({
  head: () => ({
    meta: [
      { title: "Visitor Score — Admin NerTracker" },
      { name: "description", content: "Pontuação de 0 a 1000 para classificar a qualidade do tráfego." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: VisitorScoresPage,
});

function VisitorScoresPage() {
  const { allowed, loading } = useRequireRole("admin");
  const list = useServerFn(listVisitorScores);
  const [rows, setRows] = useState<VisitorScoreRow[]>([]);
  const [tier, setTier] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const res = await list({ data: { limit: 200, offset: 0, tier: tier || undefined } });
      setRows(res.rows);
    } finally {
      setBusy(false);
    }
  }, [list, tier]);

  useEffect(() => {
    if (allowed) void load();
  }, [allowed, load]);

  if (loading) return <Loader2 className="h-5 w-5 animate-spin" />;
  if (!allowed) return null;

  const avg = rows.length ? Math.round(rows.reduce((a, r) => a + r.score, 0) / rows.length) : 0;

  return (
    <div className="space-y-4">
      <PageHeader
        title="Visitor Score"
        description="Score 0–1000 a partir de tempo e profundidade de navegação, sessões, recência, origem e confiança."
      />

      <Card>
        <CardContent className="space-y-2 p-4">
          <p className="text-sm text-muted-foreground">Score médio do período</p>
          <p className="text-3xl font-semibold">{avg}</p>
          <Progress value={avg / 10} />
        </CardContent>
      </Card>

      <div className="flex flex-wrap items-center gap-2">
        <select
          className="h-9 rounded-md border bg-background px-2 text-sm"
          value={tier}
          onChange={(e) => setTier(e.target.value)}
        >
          <option value="">Todos os níveis</option>
          {SCORE_TIERS.map((t) => (
            <option key={t} value={t}>
              {t}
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
                <TableHead>Nível</TableHead>
                <TableHead className="text-right">Score</TableHead>
                <TableHead>Composição</TableHead>
                <TableHead className="text-right">Calculado</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-sm text-muted-foreground">
                    Nenhum score calculado ainda.
                  </TableCell>
                </TableRow>
              )}
              {rows.map((r) => (
                <TableRow key={r.visitor_id}>
                  <TableCell className="max-w-[220px] truncate font-mono text-xs">{r.visitor_id}</TableCell>
                  <TableCell>
                    <Badge variant="secondary">{r.tier}</Badge>
                  </TableCell>
                  <TableCell className="text-right font-semibold">{r.score}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {Object.entries(r.breakdown ?? {})
                      .map(([k, v]) => `${k}:${v}`)
                      .join(" · ")}
                  </TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(r.computed_at).toLocaleString("pt-BR")}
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

/**
 * MÓDULO INDEPENDENTE — Resumo visual do diff de segurança (por severidade e
 * tipo de mudança) em /admin/security-exceptions.
 */
import { ArrowDownRight, ArrowUpRight, PieChart } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { buildDiffVisualSummary, changeTone } from "@/lib/security-diff-visual";
import type { DiffEntryLike } from "@/lib/security-diff-export";

export function SecurityDiffSummaryCard({ entries }: { entries: DiffEntryLike[] | null | undefined }) {
  const s = buildDiffVisualSummary(entries);
  if (!s.total) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <PieChart className="h-4 w-4" /> Resumo do diff ({s.total} achado(s))
        </CardTitle>
        <CardDescription>
          Placar de impacto {s.impactScore >= 0 ? `+${s.impactScore}` : s.impactScore} · {s.fixedIds.length}{" "}
          corrigido(s) · {s.regressedIds.length} regressão(ões)
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-6 md:grid-cols-2">
        <div className="space-y-3">
          <p className="text-xs font-medium text-muted-foreground">Por tipo de mudança</p>
          {s.byChange.map((b) => (
            <div key={b.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <Badge variant={changeTone(b.key)}>{b.label}</Badge>
                <span className="text-muted-foreground">
                  {b.count} · {b.pct}%
                </span>
              </div>
              <Progress value={b.pct} className="h-1.5" />
            </div>
          ))}
        </div>

        <div className="space-y-3">
          <p className="text-xs font-medium text-muted-foreground">Por severidade (após)</p>
          {s.bySeverityAfter.map((b) => (
            <div key={b.key} className="space-y-1">
              <div className="flex items-center justify-between text-xs">
                <Badge variant="outline">{b.key}</Badge>
                <span className="text-muted-foreground">
                  {b.count} · {b.pct}%
                </span>
              </div>
              <Progress value={b.pct} className="h-1.5" />
            </div>
          ))}
        </div>

        {s.fixedIds.length > 0 && (
          <div className="md:col-span-2">
            <p className="mb-1 text-xs font-medium text-muted-foreground">internal_ids corrigidos</p>
            <div className="flex flex-wrap gap-1">
              {s.fixedIds.map((id) => (
                <Badge key={id} variant="secondary" className="font-mono text-[10px]">
                  {id}
                </Badge>
              ))}
            </div>
          </div>
        )}

        {s.severityMoves.length > 0 && (
          <div className="md:col-span-2 space-y-1">
            <p className="text-xs font-medium text-muted-foreground">Mudanças de severidade</p>
            {s.severityMoves.map((m) => (
              <p key={m.internal_id} className="flex items-center gap-2 text-xs">
                {m.direction === "up" ? (
                  <ArrowUpRight className="h-3.5 w-3.5 text-destructive" />
                ) : (
                  <ArrowDownRight className="h-3.5 w-3.5 text-muted-foreground" />
                )}
                <span className="font-mono text-[11px]">{m.internal_id}</span>
                <span className="text-muted-foreground">
                  {m.from} → {m.to}
                </span>
              </p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

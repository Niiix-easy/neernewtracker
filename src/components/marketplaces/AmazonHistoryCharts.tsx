/**
 * MÓDULO INDEPENDENTE (UI) — KPIs e gráficos do histórico "Testar conexão".
 *
 * Recebe as linhas já filtradas pelo período e mostra taxa de sucesso/erro,
 * tempo médio/p95, evolução diária e distribuição por conta e resultado.
 */
import { useMemo } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip as RTooltip,
  XAxis,
  YAxis,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  computeHistoryKpis,
  historyByAccount,
  historyByDay,
  historyByResult,
} from "@/lib/amazon-history-charts";
import { formatDuration, type ConnectionTestRow } from "@/lib/marketplace-connection-tests";

const OK_COLOR = "hsl(var(--primary))";
const FAIL_COLOR = "hsl(var(--destructive))";

export function AmazonHistoryCharts({ rows }: { rows: ConnectionTestRow[] }) {
  const kpis = useMemo(() => computeHistoryKpis(rows), [rows]);
  const byDay = useMemo(() => historyByDay(rows), [rows]);
  const byAccount = useMemo(() => historyByAccount(rows), [rows]);
  const byResult = useMemo(() => historyByResult(rows), [rows]);

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Kpi label="Taxa de sucesso" value={`${kpis.successRatePct}%`} />
        <Kpi label="Taxa de erro" value={`${kpis.failureRatePct}%`} />
        <Kpi label="Tempo médio" value={formatDuration(kpis.avgDurationMs)} />
        <Kpi label="p95" value={formatDuration(kpis.p95DurationMs)} />
        <Kpi label="Contas no período" value={String(kpis.accounts)} />
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Sucesso × falha por dia</CardTitle>
          </CardHeader>
          <CardContent className="h-[260px]">
            {byDay.length ? (
              <ResponsiveContainer>
                <BarChart data={byDay}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="day" fontSize={11} />
                  <YAxis fontSize={11} allowDecimals={false} />
                  <RTooltip />
                  <Legend />
                  <Bar dataKey="ok" name="Sucesso" stackId="a" fill={OK_COLOR} />
                  <Bar dataKey="failed" name="Falha" stackId="a" fill={FAIL_COLOR} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Empty />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Tempo médio por dia (ms)</CardTitle>
          </CardHeader>
          <CardContent className="h-[260px]">
            {byDay.length ? (
              <ResponsiveContainer>
                <LineChart data={byDay}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="day" fontSize={11} />
                  <YAxis fontSize={11} />
                  <RTooltip />
                  <Line type="monotone" dataKey="avgMs" name="Média (ms)" stroke={OK_COLOR} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <Empty />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Distribuição por resultado</CardTitle>
          </CardHeader>
          <CardContent className="h-[260px]">
            {kpis.total ? (
              <ResponsiveContainer>
                <PieChart>
                  <RTooltip />
                  <Legend />
                  <Pie data={byResult} dataKey="value" nameKey="name" innerRadius={50} outerRadius={85}>
                    {byResult.map((s) => (
                      <Cell key={s.key} fill={s.key === "ok" ? OK_COLOR : FAIL_COLOR} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <Empty />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Distribuição por conta (top 10)</CardTitle>
          </CardHeader>
          <CardContent className="h-[260px]">
            {byAccount.length ? (
              <ResponsiveContainer>
                <BarChart data={byAccount} layout="vertical">
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis type="number" fontSize={11} allowDecimals={false} />
                  <YAxis type="category" dataKey="account" width={110} fontSize={11} />
                  <RTooltip />
                  <Legend />
                  <Bar dataKey="ok" name="Sucesso" stackId="a" fill={OK_COLOR} />
                  <Bar dataKey="failed" name="Falha" stackId="a" fill={FAIL_COLOR} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <Empty />
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

function Kpi({ label, value }: { label: string; value: string }) {
  return (
    <Card>
      <CardContent className="p-4">
        <p className="text-xs text-muted-foreground">{label}</p>
        <p className="mt-1 text-2xl font-semibold">{value}</p>
      </CardContent>
    </Card>
  );
}

function Empty() {
  return (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      Sem dados no período filtrado.
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  BarChart,
  Bar,
} from "recharts";
import {
  Target,
  Users,
  MousePointer2,
  TrendingUp,
  AlertCircle,
  Brain,
  Download,
  Filter,
  RefreshCw,
} from "lucide-react";

export const Route = createFileRoute("/_authenticated/analista-campanha")({
  beforeLoad: ({ context }) => {
    // Basic auth check already handled by pathless layout _authenticated
  },
  head: () => ({
    meta: [
      { title: "Analista de Campanha — NerTracker" },
      { name: "description", content: "Diagnóstico inteligente de performance, atribuição e qualidade de tráfego para campanhas digitais." },
      { property: "og:title", content: "Analista de Campanha — NerTracker" },
      { property: "og:description", content: "Diagnóstico inteligente de performance, atribuição e qualidade de tráfego para campanhas digitais." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AnalistaCampanhaPage,
});

const mockData = {
  summary: {
    totalSpend: 12450.5,
    conversions: 482,
    roas: 4.8,
    score: 82,
    fraudRisk: "Baixo",
  },
  platforms: [
    { name: "Meta Ads", spend: 7200, revenue: 38500, roas: 5.35, score: 88 },
    { name: "Google Ads", spend: 4100, revenue: 16800, roas: 4.1, score: 76 },
    { name: "TikTok Ads", spend: 1150.5, revenue: 4500, roas: 3.91, score: 65 },
  ],
  trends: [
    { date: "01/08", roas: 4.2, spend: 400 },
    { date: "02/08", roas: 4.5, spend: 420 },
    { date: "03/08", roas: 3.8, spend: 380 },
    { date: "04/08", roas: 5.1, spend: 450 },
    { date: "05/08", roas: 4.9, spend: 440 },
    { date: "06/08", roas: 5.4, spend: 460 },
    { date: "07/08", roas: 4.8, spend: 430 },
  ],
  insights: [
    {
      type: "opportunity",
      title: "Escalar Meta Ads (BF 2025)",
      description: "ROAS 5.3x sustentado com baixo risco de fraude. Sugestão: Aumentar orçamento em 15%.",
      impact: "Alto",
    },
    {
      type: "warning",
      title: "Desvio no TikTok Ads",
      description: "Custo por lead subiu 22% nas últimas 48h. Verifique saturação de criativos.",
      impact: "Médio",
    },
    {
      type: "fraud",
      title: "Tráfego Suspeito Detectado",
      description: "Detectamos 4.2% de cliques de datacenters na campanha 'Google_Search_Marca'.",
      impact: "Baixo",
    },
  ],
};

function AnalistaCampanhaPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Analista de Campanha"
        description="Diagnóstico inteligente de performance, atribuição e qualidade de tráfego."
        actions={
          <div className="flex gap-2">
            <Button variant="outline" size="sm">
              <RefreshCw className="mr-2 h-4 w-4" /> Recalcular
            </Button>
            <Button variant="outline" size="sm">
              <Download className="mr-2 h-4 w-4" /> Exportar Laudo
            </Button>
            <Button size="sm" className="bg-primary text-primary-foreground hover:bg-primary/90">
              <Brain className="mr-2 h-4 w-4" /> Consultar Gemini
            </Button>
          </div>
        }
      />

      <MockNotice />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">ROAS Global</CardTitle>
            <TrendingUp className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{mockData.summary.roas}x</div>
            <p className="text-xs text-muted-foreground">+0.4x em relação a ontem</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Conversões</CardTitle>
            <Target className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{mockData.summary.conversions}</div>
            <p className="text-xs text-muted-foreground">89.2% de precisão na atribuição</p>
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Campanha Score</CardTitle>
            <Brain className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{mockData.summary.score}/100</div>
            <Progress value={mockData.summary.score} className="mt-2" />
          </CardContent>
        </Card>
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium">Risco de Fraude</CardTitle>
            <ShieldAlert className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-teal-600">{mockData.summary.fraudRisk}</div>
            <p className="text-xs text-muted-foreground">Monitorando 12 sinais comportamentais</p>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 md:grid-cols-7">
        <Card className="col-span-4">
          <CardHeader>
            <CardTitle>Evolução de Performance</CardTitle>
            <CardDescription>Comparativo de ROAS e Gasto nos últimos 7 dias.</CardDescription>
          </CardHeader>
          <CardContent className="h-[300px]">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={mockData.trends}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="date" axisLine={false} tickLine={false} />
                <YAxis yAxisId="left" axisLine={false} tickLine={false} />
                <YAxis yAxisId="right" orientation="right" axisLine={false} tickLine={false} />
                <Tooltip />
                <Line
                  yAxisId="left"
                  type="monotone"
                  dataKey="roas"
                  stroke="hsl(var(--primary))"
                  strokeWidth={2}
                  dot={{ r: 4 }}
                  activeDot={{ r: 6 }}
                />
                <Line
                  yAxisId="right"
                  type="monotone"
                  dataKey="spend"
                  stroke="#94a3b8"
                  strokeWidth={2}
                  strokeDasharray="5 5"
                />
              </LineChart>
            </ResponsiveContainer>
          </CardContent>
        </Card>

        <Card className="col-span-3">
          <CardHeader>
            <CardTitle>Achados da IA (Laudo Ner)</CardTitle>
            <CardDescription>Insights gerados pelo motor de atribuição.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {mockData.insights.map((insight, idx) => (
              <div key={idx} className="flex items-start gap-3 rounded-lg border p-3">
                {insight.type === "opportunity" && <TrendingUp className="mt-0.5 h-4 w-4 text-teal-600" />}
                {insight.type === "warning" && <AlertCircle className="mt-0.5 h-4 w-4 text-amber-600" />}
                {insight.type === "fraud" && <ShieldAlert className="mt-0.5 h-4 w-4 text-red-600" />}
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{insight.title}</span>
                    <Badge variant={insight.impact === "Alto" ? "default" : "secondary"} className="text-[10px] h-4">
                      {insight.impact}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">{insight.description}</p>
                </div>
              </div>
            ))}
            <Button variant="ghost" className="w-full text-xs text-muted-foreground">
              Ver laudo completo detalhado
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Performance por Plataforma</CardTitle>
          <CardDescription>Detalhamento de custos, receitas e qualidade do tráfego.</CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plataforma</TableHead>
                <TableHead className="text-right">Gasto</TableHead>
                <TableHead className="text-right">Receita</TableHead>
                <TableHead className="text-right">ROAS</TableHead>
                <TableHead className="text-center">Score Ner</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {mockData.platforms.map((p) => (
                <TableRow key={p.name}>
                  <TableCell className="font-medium">{p.name}</TableCell>
                  <TableCell className="text-right">R$ {p.spend.toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">R$ {p.revenue.toLocaleString("pt-BR")}</TableCell>
                  <TableCell className="text-right">
                    <Badge variant={p.roas > 4 ? "default" : "secondary"}>{p.roas}x</Badge>
                  </TableCell>
                  <TableCell className="text-center">
                    <div className="flex items-center justify-center gap-2">
                      <div className="w-16">
                        <Progress value={p.score} className="h-1.5" />
                      </div>
                      <span className="text-xs font-mono">{p.score}</span>
                    </div>
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="sm">
                      <Filter className="h-4 w-4" />
                    </Button>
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

import { ShieldAlert } from "lucide-react";

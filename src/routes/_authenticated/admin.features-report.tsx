/**
 * Relatório de funcionalidades — visão consolidada, por módulo, do que está
 * ativo, quando foi verificado pela última vez e como acessar ações/logs.
 *
 * Fonte dos timestamps
 * --------------------
 * A página é 100% client-side: usa `localStorage` como cache de "última
 * verificação por módulo" que outras telas do admin atualizam via
 * `markFeatureChecked(moduleId)` (helper exportado no fim do arquivo). Isso
 * evita criar novas tabelas/RPCs só para exibir "última vez que rodei X" — os
 * timestamps ficam por navegador/usuário e servem como diagnóstico rápido.
 *
 * Cada módulo lista:
 *   • status (ok/warn/off) baseado em heurística estática do build atual;
 *   • última verificação registrada (ou "—" se nunca marcada);
 *   • ações rápidas (links `to` para as telas relevantes) e links de logs.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useRequireRole } from "@/lib/require-role";

type FeatureStatus = "ok" | "warn" | "off";

type FeatureAction = { label: string; to: string; kind?: "action" | "logs" };

type FeatureModule = {
  id: string;
  name: string;
  status: FeatureStatus;
  description: string;
  actions: FeatureAction[];
};

const MODULES: FeatureModule[] = [
  {
    id: "auth",
    name: "Autenticação & Sessão",
    status: "ok",
    description: "Login por email/senha + Google. Sessão persistente e refresh automático.",
    actions: [
      { label: "Usuários", to: "/admin/usuarios" },
      { label: "Eventos de authz", to: "/admin/authz-events", kind: "logs" },
    ],
  },
  {
    id: "marketplaces",
    name: "Marketplaces",
    status: "ok",
    description: "Sincronização automática (15 min), credenciais e reautorização por conta.",
    actions: [
      { label: "Status", to: "/admin/marketplace-status" },
      { label: "Auditoria de credenciais", to: "/admin/marketplace-credential-audit", kind: "logs" },
      { label: "Webhooks", to: "/admin/marketplace-webhooks", kind: "logs" },
    ],
  },
  {
    id: "stripe",
    name: "Stripe / Pagamentos",
    status: "warn",
    description: "Webhook com idempotência e correlation-id. Chaves live exigem setup manual.",
    actions: [
      { label: "Setup", to: "/admin/stripe-setup" },
      { label: "Entregas", to: "/admin/stripe-deliveries", kind: "logs" },
      { label: "Batch jobs", to: "/admin/stripe-batch-jobs", kind: "logs" },
      { label: "Assinaturas", to: "/admin/assinaturas" },
    ],
  },
  {
    id: "planos",
    name: "Planos & Preços",
    status: "ok",
    description: "Sincronização com Stripe, histórico auditável e diff de payloads.",
    actions: [
      { label: "Planos", to: "/admin/planos" },
      { label: "Auditoria", to: "/admin/planos/auditoria", kind: "logs" },
    ],
  },
  {
    id: "fiscal",
    name: "Fiscal / SEFAZ",
    status: "ok",
    description: "Focus NFe, deep-links rate-limited, RBAC para funções sensíveis.",
    actions: [
      { label: "SEFAZ", to: "/admin/fiscal-sefaz" },
      { label: "Deep-links rejeitados", to: "/admin/fiscal-deeplinks-rejected", kind: "logs" },
    ],
  },
  {
    id: "notifications",
    name: "Notificações",
    status: "ok",
    description: "Reenvios com backoff, agendamento futuro, janelas de silêncio.",
    actions: [
      { label: "Destinos de alerta", to: "/admin/alert-destinations" },
      { label: "Auditoria de alertas", to: "/admin/alert-audit", kind: "logs" },
    ],
  },
  {
    id: "exports",
    name: "Exportações assíncronas",
    status: "ok",
    description: "CSV/JSON com progresso, retomada de falha, links assinados 24h.",
    actions: [
      { label: "Auditoria de retenção", to: "/admin/retention", kind: "logs" },
    ],
  },
  {
    id: "e2e",
    name: "E2E & Diagnóstico",
    status: "ok",
    description: "Reruns por módulo, seeds, diff automático PDF/CSV/JSON.",
    actions: [
      { label: "Runs", to: "/admin/e2e-runs" },
      { label: "Seeds", to: "/admin/e2e-seeds" },
      { label: "Auditoria de reruns", to: "/admin/e2e-rerun-audit", kind: "logs" },
    ],
  },
  {
    id: "security",
    name: "Segurança",
    status: "ok",
    description: "Scan agendado + diff automático entre runs, RLS por role.",
    actions: [
      { label: "Findings", to: "/admin/security-findings" },
      { label: "Diff runs", to: "/admin/security-diff-run", kind: "logs" },
    ],
  },
  {
    id: "telemetry",
    name: "Telemetria & Saúde",
    status: "ok",
    description: "Cron health, métricas de streaming, ping de módulos.",
    actions: [
      { label: "Saúde módulos", to: "/admin/module-health", kind: "logs" },
      { label: "Saúde telemetria", to: "/admin/telemetry-health", kind: "logs" },
      { label: "Cron health", to: "/admin/cron-health", kind: "logs" },
    ],
  },
];

const STORAGE_KEY = "features-report:last-checked";

function readLastChecked(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(window.localStorage.getItem(STORAGE_KEY) || "{}");
  } catch {
    return {};
  }
}

function writeLastChecked(map: Record<string, string>) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
}

/**
 * Marca uma feature como verificada agora. Outras telas do admin podem chamar
 * `markFeatureChecked("stripe")` ao terminar um teste manual.
 */
export function markFeatureChecked(id: string) {
  const map = readLastChecked();
  map[id] = new Date().toISOString();
  writeLastChecked(map);
}

function fmt(iso?: string) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("pt-BR");
  } catch {
    return iso;
  }
}

function StatusBadge({ status }: { status: FeatureStatus }) {
  if (status === "ok") return <Badge className="bg-primary/15 text-primary">Operacional</Badge>;
  if (status === "warn") return <Badge className="bg-warning/15 text-warning-foreground">Atenção</Badge>;
  return <Badge variant="secondary">Desativado</Badge>;
}

function FeaturesReport() {
  useRequireRole("admin");
  const [lastChecked, setLastChecked] = useState<Record<string, string>>({});

  useEffect(() => {
    setLastChecked(readLastChecked());
  }, []);

  const summary = useMemo(() => {
    const totals = { ok: 0, warn: 0, off: 0 };
    for (const m of MODULES) totals[m.status]++;
    return totals;
  }, []);

  const check = (id: string) => {
    const now = new Date().toISOString();
    const next = { ...lastChecked, [id]: now };
    setLastChecked(next);
    writeLastChecked(next);
  };

  return (
    <div className="container mx-auto p-6">
      <PageHeader
        title="Relatório de funcionalidades"
        description="Status consolidado por módulo, com timestamps de verificação e atalhos para ações e logs relevantes."
      />

      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Operacional</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-primary">{summary.ok}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Atenção</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold">{summary.warn}</div></CardContent>
        </Card>
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-xs text-muted-foreground">Desativado</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-semibold text-muted-foreground">{summary.off}</div></CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader><CardTitle>Módulos</CardTitle></CardHeader>
        <CardContent>
          <Table aria-label="Status por módulo">
            <TableHeader>
              <TableRow>
                <TableHead>Módulo</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Descrição</TableHead>
                <TableHead>Última verificação</TableHead>
                <TableHead>Ações / Logs</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {MODULES.map((m) => (
                <TableRow key={m.id} data-testid={`feature-row-${m.id}`}>
                  <TableCell className="font-medium">{m.name}</TableCell>
                  <TableCell><StatusBadge status={m.status} /></TableCell>
                  <TableCell className="max-w-[360px] text-sm text-muted-foreground">{m.description}</TableCell>
                  <TableCell className="whitespace-nowrap text-sm" data-testid={`feature-last-${m.id}`}>
                    {fmt(lastChecked[m.id])}
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-2">
                      {m.actions.map((a) => (
                        <Button
                          key={a.to}
                          asChild
                          size="sm"
                          variant={a.kind === "logs" ? "outline" : "secondary"}
                        >
                          <Link to={a.to as string}>
                            {a.kind === "logs" ? "📄 " : "→ "}{a.label}
                          </Link>
                        </Button>
                      ))}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => check(m.id)}
                        aria-label={`Marcar ${m.name} como verificado agora`}
                        data-testid={`feature-check-${m.id}`}
                      >
                        ✓ Marcar verificado
                      </Button>
                    </div>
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

export const Route = createFileRoute("/_authenticated/admin/features-report")({
  component: FeaturesReport,
  head: () => ({
    meta: [
      { title: "Relatório de funcionalidades — Nertracker" },
      { name: "description", content: "Status consolidado por módulo com atalhos para ações e logs." },
      { property: "og:title", content: "Relatório de funcionalidades — Nertracker" },
      { property: "og:description", content: "Status consolidado por módulo com atalhos para ações e logs." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

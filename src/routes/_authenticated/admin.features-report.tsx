/**
 * Relatório de funcionalidades — visão consolidada, por módulo, do que está
 * ativo, quando foi verificado pela última vez e como acessar ações/logs.
 *
 * Estado da UI (busca + filtro de status) é persistido em search params via
 * TanStack Router (`?q=&status=`), permitindo compartilhar a mesma visão por
 * link. Os timestamps de "última verificação" continuam em localStorage por
 * navegador (ver `markFeatureChecked`).
 *
 * Exportação CSV/JSON respeita busca + filtro atuais e inclui os links de
 * ações/logs de cada módulo — útil para relatórios operacionais externos.
 */
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { zodValidator, fallback } from "@tanstack/zod-adapter";
import { z } from "zod";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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
    actions: [{ label: "Auditoria de retenção", to: "/admin/retention", kind: "logs" }],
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
export function markFeatureChecked(id: string) {
  const map = readLastChecked();
  map[id] = new Date().toISOString();
  writeLastChecked(map);
}
function fmt(iso?: string) {
  if (!iso) return "—";
  try { return new Date(iso).toLocaleString("pt-BR"); } catch { return iso; }
}
function StatusBadge({ status }: { status: FeatureStatus }) {
  if (status === "ok") return <Badge className="bg-primary/15 text-primary">Operacional</Badge>;
  if (status === "warn") return <Badge className="bg-warning/15 text-warning-foreground">Atenção</Badge>;
  return <Badge variant="secondary">Desativado</Badge>;
}

/** Escapa uma célula CSV, incluindo hardening contra CSV-injection. */
function csvCell(v: unknown): string {
  const s = v == null ? "" : String(v);
  const safe = /^[=+\-@\t]/.test(s) ? "'" + s : s;
  if (/[",\n\r]/.test(safe)) return '"' + safe.replace(/"/g, '""') + '"';
  return safe;
}
function download(name: string, mime: string, body: string) {
  const blob = new Blob([body], { type: mime });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

const STATUS_VALUES = ["all", "ok", "warn", "off"] as const;
type StatusFilter = (typeof STATUS_VALUES)[number];

const searchSchema = z.object({
  q: fallback(z.string(), "").default(""),
  status: fallback(z.string(), "all").default("all"),
});

function FeaturesReport() {
  useRequireRole("admin");
  const { q, status } = Route.useSearch();
  const navigate = useNavigate({ from: "/admin/features-report" });
  const [lastChecked, setLastChecked] = useState<Record<string, string>>({});

  useEffect(() => { setLastChecked(readLastChecked()); }, []);

  const safeStatus: StatusFilter = (STATUS_VALUES as readonly string[]).includes(status)
    ? (status as StatusFilter) : "all";
  const term = q.trim().toLowerCase();

  const filtered = useMemo(() => {
    return MODULES.filter((m) => {
      if (safeStatus !== "all" && m.status !== safeStatus) return false;
      if (!term) return true;
      return (
        m.name.toLowerCase().includes(term) ||
        m.id.toLowerCase().includes(term) ||
        m.description.toLowerCase().includes(term)
      );
    });
  }, [term, safeStatus]);

  const summary = useMemo(() => {
    const totals = { ok: 0, warn: 0, off: 0 };
    for (const m of MODULES) totals[m.status]++;
    return totals;
  }, []);

  const setSearch = (patch: { q?: string; status?: StatusFilter }) => {
    navigate({
      search: (prev: { q: string; status: string }) => ({
        q: patch.q ?? prev.q,
        status: patch.status ?? prev.status,
      }),
      replace: true,
    });
  };

  const check = (id: string) => {
    const now = new Date().toISOString();
    const next = { ...lastChecked, [id]: now };
    setLastChecked(next);
    writeLastChecked(next);
  };

  const exportRows = () =>
    filtered.map((m) => ({
      id: m.id,
      name: m.name,
      status: m.status,
      description: m.description,
      lastChecked: lastChecked[m.id] ?? "",
      actions: m.actions.map((a) => ({
        label: a.label, to: a.to, kind: a.kind ?? "action",
      })),
    }));

  const exportCsv = () => {
    const rows = exportRows();
    const headers = ["id", "name", "status", "description", "last_checked", "action_labels", "action_urls", "log_labels", "log_urls"];
    const lines = [headers.map(csvCell).join(",")];
    for (const r of rows) {
      const acts = r.actions.filter((a) => a.kind === "action");
      const logs = r.actions.filter((a) => a.kind === "logs");
      lines.push([
        r.id, r.name, r.status, r.description, r.lastChecked,
        acts.map((a) => a.label).join("|"),
        acts.map((a) => a.to).join("|"),
        logs.map((a) => a.label).join("|"),
        logs.map((a) => a.to).join("|"),
      ].map(csvCell).join(","));
    }
    download("features-report.csv", "text/csv;charset=utf-8", lines.join("\n") + "\n");
  };

  const exportJson = () => {
    const payload = {
      schema: "features-report/1",
      generatedAt: new Date().toISOString(),
      state: { q, status: safeStatus },
      totals: { all: MODULES.length, filtered: filtered.length, ...summary },
      modules: exportRows(),
    };
    download("features-report.json", "application/json;charset=utf-8", JSON.stringify(payload, null, 2));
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
        <CardHeader>
          <CardTitle>Módulos</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="mb-4 flex flex-wrap items-center gap-2" role="search" aria-label="Filtros de módulos">
            <label className="sr-only" htmlFor="features-search">Buscar módulo</label>
            <Input
              id="features-search"
              data-testid="features-search"
              placeholder="Buscar por nome, id ou descrição…"
              value={q}
              onChange={(e) => setSearch({ q: e.target.value })}
              className="max-w-sm"
            />
            <div className="flex flex-wrap gap-1" role="radiogroup" aria-label="Filtrar por status">
              {STATUS_VALUES.map((s) => (
                <Button
                  key={s}
                  size="sm"
                  variant={safeStatus === s ? "default" : "outline"}
                  role="radio"
                  aria-checked={safeStatus === s}
                  data-testid={`features-status-${s}`}
                  onClick={() => setSearch({ status: s })}
                >
                  {s === "all" ? "Todos" : s === "ok" ? "Operacional" : s === "warn" ? "Atenção" : "Desativado"}
                </Button>
              ))}
            </div>
            <div className="ml-auto flex gap-2">
              <Button size="sm" variant="secondary" onClick={exportCsv} data-testid="features-export-csv">
                ⬇︎ CSV (filtrado)
              </Button>
              <Button size="sm" variant="secondary" onClick={exportJson} data-testid="features-export-json">
                ⬇︎ JSON (filtrado)
              </Button>
            </div>
          </div>

          <div className="mb-2 text-xs text-muted-foreground" role="status" aria-live="polite" data-testid="features-count">
            Exibindo {filtered.length} de {MODULES.length} módulo(s)
          </div>

          {filtered.length === 0 ? (
            <div className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
              Nenhum módulo corresponde aos filtros atuais.
            </div>
          ) : (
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
                {filtered.map((m) => (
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
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export const Route = createFileRoute("/_authenticated/admin/features-report")({
  validateSearch: zodValidator(searchSchema),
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

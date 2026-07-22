import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { RefreshCw, Download, ShieldCheck, ShieldAlert } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useRequireRole, AccessDeniedCard } from "@/lib/require-role";
import { listMarketplaceCredentialAudit } from "@/lib/marketplace-status.functions";
import { toCsv, downloadCsv } from "@/lib/csv";

export const Route = createFileRoute("/_authenticated/admin/marketplace-credential-audit")({
  ssr: false,
  head: () => ({
    meta: [
      { title: "Auditoria de credenciais de marketplace — Admin" },
      { name: "description", content: "Trilha de auditoria para ações de testar e reconectar credenciais." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: Page,
});

function Page() {
  const role = useRequireRole("admin", { mode: "deny" });
  const listFn = useServerFn(listMarketplaceCredentialAudit);
  const [action, setAction] = useState<string>("__all__");
  const [actorEmail, setActorEmail] = useState("");
  const [platform, setPlatform] = useState<string>("__all__");
  const [result, setResult] = useState<"success" | "failed" | "any">("any");

  const { data, refetch, isFetching } = useQuery({
    queryKey: ["admin", "marketplace-credential-audit", action, actorEmail, platform, result],
    queryFn: () =>
      listFn({
        data: {
          action: action === "__all__" ? undefined : action,
          actorEmail: actorEmail || undefined,
          platform: platform === "__all__" ? undefined : platform,
          result,
        },
      }),
    enabled: role.allowed,
  });

  const rows = data?.rows ?? [];

  const csvCols = useMemo(
    () => [
      { key: "created_at" as const, header: "created_at", value: (r: any) => r.created_at },
      { key: "action" as const, header: "action", value: (r: any) => r.action },
      { key: "actor_email" as const, header: "actor_email", value: (r: any) => r.actor_email ?? "" },
      { key: "platform" as const, header: "platform", value: (r: any) => r.payload?.platform ?? "" },
      { key: "account_label" as const, header: "account_label", value: (r: any) => r.payload?.account_label ?? "" },
      { key: "connection_id" as const, header: "connection_id", value: (r: any) => r.payload?.connection_id ?? "" },
      { key: "ok" as const, header: "ok", value: (r: any) => (r.payload?.ok === undefined ? "" : r.payload.ok ? "true" : "false") },
      { key: "error" as const, header: "error", value: (r: any) => r.payload?.error ?? "" },
      { key: "details" as const, header: "details", value: (r: any) => r.details ?? "" },
    ],
    [],
  );


  if (!role.allowed) return <AccessDeniedCard />;

  return (
    <div className="space-y-4 p-4 md:p-6">
      <PageHeader
        title="Auditoria de credenciais de marketplace"
        description="Rastreia quem executou testar e reconectar credenciais, quando e o resultado — sem expor tokens."
      />
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base">Eventos ({rows.length})</CardTitle>
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" onClick={() => refetch()} disabled={isFetching}>
              <RefreshCw className={"mr-2 h-4 w-4 " + (isFetching ? "animate-spin" : "")} /> Atualizar
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => downloadCsv("marketplace-credential-audit.csv", toCsv(rows as any[], csvCols as any))}
              disabled={rows.length === 0}
            >
              <Download className="mr-2 h-4 w-4" /> CSV
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Select value={action} onValueChange={setAction}>
              <SelectTrigger className="w-56"><SelectValue placeholder="Ação" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Todas as ações</SelectItem>
                <SelectItem value="marketplace_credential_test">Testar</SelectItem>
                <SelectItem value="marketplace_credential_reconnect">Reconectar</SelectItem>
              </SelectContent>
            </Select>
            <Select value={platform} onValueChange={setPlatform}>
              <SelectTrigger className="w-48"><SelectValue placeholder="Plataforma" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">Todas as plataformas</SelectItem>
                {["shopify","woocommerce","nuvemshop","hotmart","kiwify","eduzz","mercadolivre","shopee"].map((p) => (
                  <SelectItem key={p} value={p}>{p}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={result} onValueChange={(v) => setResult(v as any)}>
              <SelectTrigger className="w-40"><SelectValue placeholder="Resultado" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="any">Qualquer</SelectItem>
                <SelectItem value="success">Sucesso</SelectItem>
                <SelectItem value="failed">Falha</SelectItem>
              </SelectContent>
            </Select>
            <Input
              placeholder="Email do executor..."
              value={actorEmail}
              onChange={(e) => setActorEmail(e.target.value)}
              className="w-64"
            />
          </div>
          <div className="rounded-md border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Quando</TableHead>
                  <TableHead>Ação</TableHead>
                  <TableHead>Executor</TableHead>
                  <TableHead>Plataforma</TableHead>
                  <TableHead>Conta</TableHead>
                  <TableHead>Resultado</TableHead>
                  <TableHead>Detalhe</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.map((r: any) => (
                  <TableRow key={r.id}>
                    <TableCell className="text-xs text-muted-foreground">{new Date(r.created_at).toLocaleString("pt-BR")}</TableCell>
                    <TableCell>
                      <Badge variant="outline">
                        {r.action === "marketplace_credential_test" ? "Testar" : "Reconectar"}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs">{r.actor_email ?? r.actor_id?.slice(0, 8)}</TableCell>
                    <TableCell className="text-xs">{r.payload?.platform ?? "—"}</TableCell>
                    <TableCell className="text-xs">{r.payload?.account_label ?? "—"}</TableCell>
                    <TableCell>
                      {r.payload?.ok ? (
                        <Badge className="bg-emerald-500/15 text-emerald-600"><ShieldCheck className="mr-1 h-3 w-3" />ok</Badge>
                      ) : (
                        <Badge className="bg-red-500/15 text-red-600"><ShieldAlert className="mr-1 h-3 w-3" />falha</Badge>
                      )}
                    </TableCell>
                    <TableCell className="max-w-[320px] truncate text-xs">{r.details ?? r.payload?.error ?? ""}</TableCell>
                  </TableRow>
                ))}
                {rows.length === 0 && (
                  <TableRow>
                    <TableCell colSpan={7} className="text-center text-sm text-muted-foreground">
                      Nenhum evento no filtro atual.
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

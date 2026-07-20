/**
 * /admin/audit-sensitive — visualização do log de ações sensíveis
 * (reenvio de notificações, exports, acesso cross-user via ?userId=).
 * Persistido em localStorage por logSensitiveAction() enquanto uma
 * tabela dedicada não é criada.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Trash2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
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
  useEffect(() => {
    if (allowed) setEntries(listSensitiveAudit());
  }, [allowed]);
  if (loading || !allowed) return null;

  return (
    <div>
      <PageHeader
        title="Auditoria de ações sensíveis"
        description="Reenvios, exports (CSV/JSON) e acessos cross-user via ?userId=."
        actions={
          <Button
            variant="outline"
            size="sm"
            onClick={() => { clearSensitiveAudit(); setEntries([]); }}
          >
            <Trash2 className="h-4 w-4 mr-2" /> Limpar
          </Button>
        }
      />
      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Quando</TableHead>
                <TableHead>Ação</TableHead>
                <TableHead>Executor</TableHead>
                <TableHead>Rota</TableHead>
                <TableHead>Alvo</TableHead>
                <TableHead>Detalhes</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {entries.length === 0 ? (
                <TableRow><TableCell colSpan={6} className="text-center py-6 text-sm text-muted-foreground">Sem eventos registrados.</TableCell></TableRow>
              ) : entries.map((e) => (
                <TableRow key={e.id}>
                  <TableCell className="whitespace-nowrap text-xs">{new Date(e.createdAt).toLocaleString("pt-BR")}</TableCell>
                  <TableCell><Badge variant="outline">{e.action}</Badge></TableCell>
                  <TableCell className="text-xs">{e.actorEmail ?? e.actorId ?? "—"}</TableCell>
                  <TableCell className="text-xs font-mono">{e.route}</TableCell>
                  <TableCell className="text-xs">{e.target ?? "—"}</TableCell>
                  <TableCell className="text-xs">{e.details ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

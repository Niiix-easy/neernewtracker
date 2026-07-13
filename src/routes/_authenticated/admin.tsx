import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect } from "react";
import { PageHeader, MetricCard, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useAuth } from "@/lib/mock-auth";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({ meta: [{ title: "Admin — NeerTracker" }, { name: "robots", content: "noindex" }] }),
  component: AdminPage,
});

const users = [
  { name: "Admin Demo", email: "admin@neertracker.local", plan: "pro", projects: 4, joined: "2026-05-12" },
  { name: "Usuário Demo", email: "demo@neertracker.local", plan: "free", projects: 1, joined: "2026-07-01" },
  { name: "Ana Souza", email: "ana@exemplo.com", plan: "pro", projects: 2, joined: "2026-06-04" },
  { name: "Bruno Lima", email: "bruno@exemplo.com", plan: "free", projects: 1, joined: "2026-06-22" },
];

function AdminPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  // Verificação de papel — no banco real vira `has_role(auth.uid(), 'admin')`.
  useEffect(() => {
    if (user && user.role !== "admin") {
      toast.error("Acesso restrito ao painel administrativo.");
      navigate({ to: "/resumo", replace: true });
    }
  }, [user, navigate]);

  if (!user || user.role !== "admin") return null;

  return (
    <div>
      <PageHeader
        title="Painel administrativo"
        description="Métricas da plataforma e gestão de usuários."
      />
      <MockNotice />

      <div className="grid gap-4 md:grid-cols-4">
        <MetricCard label="Usuários totais" value="1.284" delta="+42 no mês" positive />
        <MetricCard label="Assinantes Pro" value="217" delta="+8" positive />
        <MetricCard label="Eventos rastreados (30d)" value="4,2M" delta="+11%" positive />
        <MetricCard label="MRR" value="R$ 21.049" delta="+R$ 776" positive />
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle>Usuários recentes</CardTitle></CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Plano</TableHead>
                <TableHead className="text-right">Projetos</TableHead>
                <TableHead className="text-right">Cadastro</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.email}>
                  <TableCell className="font-medium">{u.name}</TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <Badge className={u.plan === "pro" ? "bg-primary/15 text-primary" : "bg-muted"}>
                      {u.plan}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-right">{u.projects}</TableCell>
                  <TableCell className="text-right text-xs text-muted-foreground">
                    {new Date(u.joined).toLocaleDateString("pt-BR")}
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

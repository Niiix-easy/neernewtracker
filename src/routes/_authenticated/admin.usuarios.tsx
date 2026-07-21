import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useRequireRole } from "@/lib/require-role";
import { useAuth, type MockUser } from "@/lib/mock-auth";

export const Route = createFileRoute("/_authenticated/admin/usuarios")({
  head: () => ({ meta: [{ title: "Usuários — NerTracker" }, { name: "robots", content: "noindex" }] }),
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const { allowed, loading } = useRequireRole("admin");
  const { user: current, listUsers, updateUserRole, refreshUsers } = useAuth();
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<string | null>(null);

  // Recarrega a lista real (server fn) sempre que o gate liberar acesso.
  useEffect(() => {
    if (allowed) refreshUsers();
  }, [allowed, refreshUsers]);

  const users = useMemo(() => {
    if (!allowed) return [] as MockUser[];
    const all = listUsers();
    if (!q) return all;
    const n = q.toLowerCase();
    return all.filter(
      (u) => u.name.toLowerCase().includes(n) || u.email.toLowerCase().includes(n),
    );
  }, [allowed, listUsers, q]);

  if (loading || !allowed) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center">
        <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
      </div>
    );
  }

  async function changeRole(u: MockUser, role: MockUser["role"]) {
    if (u.role === role) return;
    // Guarda dupla: evita o admin logado se rebaixar e perder acesso.
    if (current?.id === u.id && role !== "admin") {
      toast.error("Você não pode remover seu próprio acesso admin.");
      return;
    }
    setPending(u.id);
    const { error } = await updateUserRole(u.id, role);
    setPending(null);
    if (error) toast.error(error);
    else toast.success(`Role de ${u.name} alterado para ${role}.`);
  }

  return (
    <div>
      <PageHeader
        title="Gerenciar usuários"
        description="Altere roles (admin/user) — persistido no armazenamento local até o Cloud ser ativado."
      />
      <MockNotice />

      <Card className="mb-4">
        <CardContent className="p-4">
          <Input
            placeholder="Buscar por nome ou e-mail…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="max-w-sm"
          />
        </CardContent>
      </Card>

      <Card>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>E-mail</TableHead>
                <TableHead>Role atual</TableHead>
                <TableHead>Cadastro</TableHead>
                <TableHead className="text-right">Alterar</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <TableRow key={u.id}>
                  <TableCell className="font-medium">
                    {u.name}
                    {current?.id === u.id && (
                      <Badge variant="outline" className="ml-2 text-[10px]">você</Badge>
                    )}
                  </TableCell>
                  <TableCell className="text-muted-foreground">{u.email}</TableCell>
                  <TableCell>
                    <Badge className={u.role === "admin" ? "bg-primary/15 text-primary" : "bg-muted"}>
                      {u.role}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground">
                    {new Date(u.createdAt).toLocaleDateString("pt-BR")}
                  </TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end">
                      <Select
                        value={u.role}
                        disabled={pending === u.id}
                        onValueChange={(v) => changeRole(u, v as MockUser["role"])}
                      >
                        <SelectTrigger className="w-32">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user">user</SelectItem>
                          <SelectItem value="admin">admin</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                  </TableCell>
                </TableRow>
              ))}
              {users.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5} className="p-8 text-center text-sm text-muted-foreground">
                    Nenhum usuário encontrado.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <p className="mt-4 text-xs text-muted-foreground">
        Guard client-side. Quando o Cloud for ativado, a alteração passará por
        <code className="mx-1 font-mono">has_role(auth.uid(), 'admin')</code>
        + RLS no servidor.
      </p>
    </div>
  );
}

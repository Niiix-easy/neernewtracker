import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Loader2, Ban, Trash2, Sparkles } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useRequireRole } from "@/lib/require-role";
import { useAuth, type MockUser } from "@/lib/mock-auth";
import { setUserBanned, deleteUserById } from "@/lib/user-management.functions";
import { useAiEnabled } from "@/hooks/use-ai-enabled";

export const Route = createFileRoute("/_authenticated/admin/usuarios")({
  head: () => ({ meta: [{ title: "Usuários — NerTracker" }, { name: "robots", content: "noindex" }] }),
  component: AdminUsersPage,
});

function AdminUsersPage() {
  const { allowed, loading } = useRequireRole("admin");
  const { user: current, listUsers, updateUserRole, refreshUsers } = useAuth();
  const [q, setQ] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState<MockUser | null>(null);
  const ai = useAiEnabled();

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

  async function toggleBlock(u: MockUser, banned: boolean) {
    if (current?.id === u.id) {
      toast.error("Você não pode bloquear a si mesmo.");
      return;
    }
    setPending(u.id);
    try {
      await setUserBanned({ data: { userId: u.id, banned } });
      refreshUsers();
      if (banned) {
        // Toast com opção de desfazer (curto período).
        toast.success(`${u.name} bloqueado.`, {
          duration: 8000,
          action: {
            label: "Desfazer",
            onClick: async () => {
              try {
                await setUserBanned({ data: { userId: u.id, banned: false } });
                toast.success(`Bloqueio de ${u.name} desfeito.`);
                refreshUsers();
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Falha ao desfazer.");
              }
            },
          },
        });
      } else {
        toast.success(`${u.name} desbloqueado.`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao alterar bloqueio.");
    } finally {
      setPending(null);
    }
  }

  // Exclusão com janela de "Desfazer" (7s). O `deleteUserById` é chamado
  // apenas depois do timeout — se o usuário clicar em Desfazer antes,
  // o timer é cancelado e nenhuma chamada ao servidor é feita.
  async function confirmDeleteUser() {
    const u = confirmDelete;
    if (!u) return;
    setConfirmDelete(null);
    let canceled = false;
    const timer = setTimeout(async () => {
      if (canceled) return;
      setPending(u.id);
      try {
        await deleteUserById({ data: { userId: u.id } });
        toast.success(`${u.name} excluído.`);
        refreshUsers();
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "Falha ao excluir usuário.");
      } finally {
        setPending(null);
      }
    }, 7000);
    toast.warning(`Excluindo ${u.name} em 7s…`, {
      duration: 7000,
      action: {
        label: "Desfazer",
        onClick: () => {
          canceled = true;
          clearTimeout(timer);
          toast.success(`Exclusão de ${u.name} cancelada.`);
        },
      },
    });
  }

  return (
    <div>
      <PageHeader
        title="Gerenciar usuários"
        description="Altere roles, bloqueie ou exclua usuários. Controle a disponibilidade da IA para todo o sistema."
      />

      <Card className="mb-4">
        <CardContent className="flex flex-wrap items-center justify-between gap-4 p-4">
          <div className="flex items-center gap-3">
            <Sparkles className="h-5 w-5 text-primary" />
            <div>
              <div className="text-sm font-medium">IA (sistema)</div>
              <div className="text-xs text-muted-foreground">
                Quando desativada, nenhum usuário poderá usar recursos de IA.
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {ai.loading ? (
              <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
            ) : (
              <>
                <Badge variant={ai.globalEnabled ? "default" : "destructive"}>
                  {ai.globalEnabled ? "Ativa" : "Desativada"}
                </Badge>
                <Switch
                  checked={ai.globalEnabled}
                  onCheckedChange={(v) => ai.setGlobalEnabled(!!v)}
                  aria-label="Alternar IA global"
                />
              </>
            )}
          </div>
        </CardContent>
      </Card>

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
                <TableHead>Role</TableHead>
                <TableHead>Cadastro</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => {
                const isMe = current?.id === u.id;
                return (
                  <TableRow key={u.id}>
                    <TableCell className="font-medium">
                      {u.name}
                      {isMe && (
                        <Badge variant="outline" className="ml-2 text-[10px]">
                          você
                        </Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{u.email}</TableCell>
                    <TableCell>
                      <Select
                        value={u.role}
                        disabled={pending === u.id || isMe}
                        onValueChange={(v) => changeRole(u, v as MockUser["role"])}
                      >
                        <SelectTrigger className="w-28">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="user">user</SelectItem>
                          <SelectItem value="viewer">viewer</SelectItem>
                          <SelectItem value="operator">operator</SelectItem>
                          <SelectItem value="admin">admin</SelectItem>
                        </SelectContent>
                      </Select>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {new Date(u.createdAt).toLocaleDateString("pt-BR")}
                    </TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={pending === u.id || isMe}
                          onClick={() => toggleBlock(u, true)}
                          title="Bloquear usuário"
                        >
                          <Ban className="mr-1 h-3 w-3" />
                          Bloquear
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={pending === u.id || isMe}
                          onClick={() => setConfirmDelete(u)}
                          title="Excluir usuário"
                        >
                          <Trash2 className="mr-1 h-3 w-3" />
                          Excluir
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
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

      <AlertDialog open={!!confirmDelete} onOpenChange={(o) => !o && setConfirmDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Excluir usuário?</AlertDialogTitle>
            <AlertDialogDescription>
              {confirmDelete
                ? `Esta ação removerá permanentemente ${confirmDelete.name} (${confirmDelete.email}) e não pode ser desfeita.`
                : ""}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDeleteUser}>Excluir</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

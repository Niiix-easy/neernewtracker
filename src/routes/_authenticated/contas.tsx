/**
 * /contas — gestão de identidades fiscais e contas do usuário.
 *
 * Um usuário pode ter várias contas, todas vinculadas a um CPF/CNPJ
 * que ele cadastra. Isso separa contextos operacionais (ex.: loja
 * física e loja online) mantendo o mesmo usuário final.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2, Plus, Check } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from "@/components/ui/select";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  listMyAccounts, listMyTaxIdentities, upsertTaxIdentity,
  createAccount, setActiveAccount,
} from "@/lib/accounts.functions";

export const Route = createFileRoute("/_authenticated/contas")({
  head: () => ({
    meta: [
      { title: "Minhas contas — NerTracker" },
      { name: "description", content: "Cadastre CPF/CNPJ e organize múltiplas contas por identidade fiscal." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Page,
});

type Account = Awaited<ReturnType<typeof listMyAccounts>>["accounts"][number];
type TaxIdentity = Awaited<ReturnType<typeof listMyTaxIdentities>>[number];

function Page() {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [identities, setIdentities] = useState<TaxIdentity[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // Form: nova identidade fiscal
  const [document, setDocument] = useState("");
  const [documentType, setDocumentType] = useState<"cpf" | "cnpj">("cpf");
  const [legalName, setLegalName] = useState("");
  const [tradeName, setTradeName] = useState("");

  // Form: nova conta
  const [newAccountName, setNewAccountName] = useState("");
  const [newAccountTaxId, setNewAccountTaxId] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [a, t] = await Promise.all([listMyAccounts(), listMyTaxIdentities()]);
      setAccounts(a.accounts);
      setActiveAccountId(a.activeAccountId);
      setIdentities(t);
    } catch (e) {
      toast.error("Falha ao carregar", { description: (e as Error).message });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleAddIdentity = async () => {
    setBusy(true);
    try {
      await upsertTaxIdentity({
        data: {
          document,
          documentType,
          legalName,
          tradeName: tradeName || null,
        },
      });
      toast.success("Identidade fiscal salva.");
      setDocument(""); setLegalName(""); setTradeName("");
      await load();
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleCreateAccount = async () => {
    if (!newAccountTaxId || !newAccountName) return;
    setBusy(true);
    try {
      await createAccount({
        data: { taxIdentityId: newAccountTaxId, displayName: newAccountName },
      });
      toast.success("Conta criada.");
      setNewAccountName(""); setNewAccountTaxId("");
      await load();
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  const handleSetActive = async (accountId: string) => {
    setBusy(true);
    try {
      await setActiveAccount({ data: { accountId } });
      setActiveAccountId(accountId);
      toast.success("Conta ativa atualizada.");
    } catch (e) {
      toast.error("Falha", { description: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <PageHeader
        title="Minhas contas"
        description="Cadastre um CPF ou CNPJ e crie múltiplas contas vinculadas a ele. Você mantém um único usuário; as contas separam contextos operacionais."
      />

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Nova identidade fiscal</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="grid grid-cols-2 gap-2">
              <div>
                <Label className="text-xs">Tipo</Label>
                <Select value={documentType} onValueChange={(v) => setDocumentType(v as "cpf" | "cnpj")}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cpf">CPF</SelectItem>
                    <SelectItem value="cnpj">CNPJ</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label className="text-xs">Documento</Label>
                <Input
                  value={document}
                  onChange={(e) => setDocument(e.target.value)}
                  placeholder={documentType === "cpf" ? "000.000.000-00" : "00.000.000/0000-00"}
                />
              </div>
            </div>
            <div>
              <Label className="text-xs">Razão social / nome</Label>
              <Input value={legalName} onChange={(e) => setLegalName(e.target.value)} />
            </div>
            <div>
              <Label className="text-xs">Nome fantasia (opcional)</Label>
              <Input value={tradeName} onChange={(e) => setTradeName(e.target.value)} />
            </div>
            <Button disabled={busy || !document || !legalName} onClick={handleAddIdentity}>
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <Plus className="mr-2 h-4 w-4" /> Salvar identidade
            </Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Nova conta</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label className="text-xs">Identidade fiscal vinculada</Label>
              <Select value={newAccountTaxId} onValueChange={setNewAccountTaxId}>
                <SelectTrigger>
                  <SelectValue placeholder={identities.length === 0 ? "Cadastre uma identidade primeiro" : "Selecione"} />
                </SelectTrigger>
                <SelectContent>
                  {identities.map((t) => (
                    <SelectItem key={t.id} value={t.id}>
                      {t.legalName} · {t.documentType.toUpperCase()} {t.document}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div>
              <Label className="text-xs">Nome exibido da conta</Label>
              <Input
                value={newAccountName}
                onChange={(e) => setNewAccountName(e.target.value)}
                placeholder="Ex.: Loja Online, Filial SP..."
              />
            </div>
            <Button
              disabled={busy || !newAccountTaxId || !newAccountName}
              onClick={handleCreateAccount}
            >
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              <Plus className="mr-2 h-4 w-4" /> Criar conta
            </Button>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-4">
        <CardHeader>
          <CardTitle className="text-base">Contas ({accounts.length})</CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Nome</TableHead>
                <TableHead>Identidade fiscal</TableHead>
                <TableHead>Papel</TableHead>
                <TableHead>Status</TableHead>
                <TableHead className="text-right">Ações</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center">
                    <Loader2 className="mx-auto h-4 w-4 animate-spin text-muted-foreground" />
                  </TableCell>
                </TableRow>
              ) : accounts.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={5} className="py-8 text-center text-muted-foreground">
                    Nenhuma conta ainda — cadastre uma identidade fiscal e crie sua primeira conta.
                  </TableCell>
                </TableRow>
              ) : (
                accounts.map((a) => (
                  <TableRow key={a.id}>
                    <TableCell className="font-medium">{a.displayName}</TableCell>
                    <TableCell className="text-xs">
                      {a.taxIdentity
                        ? `${a.taxIdentity.legalName} · ${a.taxIdentity.documentType.toUpperCase()} ${a.taxIdentity.document}`
                        : "—"}
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline">{a.role}</Badge>
                    </TableCell>
                    <TableCell>
                      {activeAccountId === a.id ? (
                        <Badge className="bg-emerald-500/15 text-emerald-500 border-emerald-500/30" variant="outline">
                          <Check className="mr-1 h-3 w-3" /> Ativa
                        </Badge>
                      ) : (
                        <Badge variant="secondary">Disponível</Badge>
                      )}
                    </TableCell>
                    <TableCell className="text-right">
                      <Button
                        size="sm"
                        variant={activeAccountId === a.id ? "ghost" : "outline"}
                        disabled={busy || activeAccountId === a.id}
                        onClick={() => void handleSetActive(a.id)}
                      >
                        {activeAccountId === a.id ? "Ativa" : "Ativar"}
                      </Button>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

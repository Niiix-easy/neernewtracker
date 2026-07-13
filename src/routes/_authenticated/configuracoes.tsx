import { createFileRoute } from "@tanstack/react-router";
import { PageHeader, MockNotice } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { useAuth } from "@/lib/mock-auth";

export const Route = createFileRoute("/_authenticated/configuracoes")({
  head: () => ({ meta: [{ title: "Configurações — NeerTracker" }] }),
  component: ConfigPage,
});

function ConfigPage() {
  const { user } = useAuth();
  return (
    <div>
      <PageHeader title="Configurações" description="Perfil, projeto e API key." />
      <MockNotice />
      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle>Perfil</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label>Nome</Label>
              <Input defaultValue={user?.name} />
            </div>
            <div className="space-y-2">
              <Label>E-mail</Label>
              <Input defaultValue={user?.email} disabled />
            </div>
            <Button>Salvar</Button>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle>Projeto</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div className="space-y-2">
              <Label>Nome do projeto</Label>
              <Input defaultValue="Meu Projeto" />
            </div>
            <div className="space-y-2">
              <Label>Modelo de atribuição</Label>
              <Select defaultValue="last_click">
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="last_click">Last click</SelectItem>
                  <SelectItem value="first_click">First click</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>API key (pixel)</Label>
              <Input value="mock-abc123-def456-ghi789" readOnly />
            </div>
            <Button>Salvar</Button>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

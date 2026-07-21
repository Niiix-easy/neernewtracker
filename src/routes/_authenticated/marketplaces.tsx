/**
 * /marketplaces — tela para o usuário conectar múltiplas contas por
 * plataforma (Shopify, WooCommerce, Nuvemshop, Hotmart, Kiwify, Eduzz,
 * Mercado Livre, Shopee). RLS garante isolamento por usuário.
 *
 * Observação: este módulo só armazena credenciais fornecidas pelo próprio
 * usuário. A troca real com cada API acontece nos jobs de sync (fora do
 * escopo desta rodada) — que devem ler `credentials` server-side.
 */
import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Plus, Trash2, Store } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  MARKETPLACE_PLATFORMS,
  listMarketplaceConnections,
  upsertMarketplaceConnection,
  deleteMarketplaceConnection,
  type MarketplacePlatform,
} from "@/lib/marketplace-connections.functions";

export const Route = createFileRoute("/_authenticated/marketplaces")({
  head: () => ({ meta: [{ title: "Marketplaces — NerTracker" }] }),
  component: MarketplacesPage,
});

function MarketplacesPage() {
  const qc = useQueryClient();
  const listFn = useServerFn(listMarketplaceConnections);
  const upsertFn = useServerFn(upsertMarketplaceConnection);
  const deleteFn = useServerFn(deleteMarketplaceConnection);

  const { data = [] } = useQuery({ queryKey: ["marketplaces"], queryFn: () => listFn() });

  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<MarketplacePlatform>("shopify");
  const [label, setLabel] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});

  const upsertMut = useMutation({
    mutationFn: (input: {
      platform: MarketplacePlatform;
      accountLabel: string;
      credentials: Record<string, string>;
    }) => upsertFn({ data: input }),
    onSuccess: () => {
      toast.success("Conta conectada.");
      qc.invalidateQueries({ queryKey: ["marketplaces"] });
      setOpen(false);
      setLabel("");
      setCreds({});
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const deleteMut = useMutation({
    mutationFn: (id: string) => deleteFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Conta removida.");
      qc.invalidateQueries({ queryKey: ["marketplaces"] });
    },
  });

  const currentPlatform = MARKETPLACE_PLATFORMS.find((p) => p.id === platform)!;

  const byPlatform = MARKETPLACE_PLATFORMS.map((p) => ({
    ...p,
    connections: data.filter((d) => d.platform === p.id),
  }));

  return (
    <div>
      <PageHeader
        title="Marketplaces conectados"
        description="Conecte múltiplas contas por plataforma. Cada conta é isolada e sincronizada individualmente."
      />

      <div className="mb-6 flex justify-end">
        <Button onClick={() => setOpen(true)}>
          <Plus className="mr-2 h-4 w-4" /> Nova conexão
        </Button>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        {byPlatform.map((p) => (
          <Card key={p.id}>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <Store className="h-4 w-4 text-primary" />
                {p.label}
                <Badge variant="secondary" className="ml-auto">
                  {p.connections.length}
                </Badge>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-2">
              {p.connections.length === 0 && (
                <p className="text-sm text-muted-foreground">Nenhuma conta conectada.</p>
              )}
              {p.connections.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between rounded-md border border-border/60 bg-card/40 p-3"
                >
                  <div>
                    <div className="text-sm font-medium">{c.account_label}</div>
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
                      <Badge
                        className={
                          c.status === "connected"
                            ? "bg-primary/15 text-primary"
                            : c.status === "error"
                            ? "bg-destructive/15 text-destructive"
                            : "bg-muted text-muted-foreground"
                        }
                      >
                        {c.status}
                      </Badge>
                      {c.last_sync_at && (
                        <span>sync: {new Date(c.last_sync_at).toLocaleString("pt-BR")}</span>
                      )}
                    </div>
                    {c.error_message && (
                      <p className="mt-1 text-xs text-destructive">{c.error_message}</p>
                    )}
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    onClick={() => {
                      if (confirm(`Remover "${c.account_label}"?`)) deleteMut.mutate(c.id);
                    }}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
            </CardContent>
          </Card>
        ))}
      </div>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Nova conexão de marketplace</DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-2">
              <Label>Plataforma</Label>
              <Select
                value={platform}
                onValueChange={(v) => {
                  setPlatform(v as MarketplacePlatform);
                  setCreds({});
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {MARKETPLACE_PLATFORMS.map((p) => (
                    <SelectItem key={p.id} value={p.id}>
                      {p.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label>Rótulo desta conta</Label>
              <Input
                placeholder="ex: Loja principal, BR / EUA…"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </div>
            {currentPlatform.fields.map((f) => (
              <div key={f} className="space-y-2">
                <Label className="font-mono text-xs">{f}</Label>
                <Input
                  type={f.includes("secret") || f.includes("token") || f.includes("key") ? "password" : "text"}
                  value={creds[f] ?? ""}
                  onChange={(e) => setCreds({ ...creds, [f]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={!label || upsertMut.isPending}
              onClick={() =>
                upsertMut.mutate({ platform, accountLabel: label, credentials: creds })
              }
            >
              Conectar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

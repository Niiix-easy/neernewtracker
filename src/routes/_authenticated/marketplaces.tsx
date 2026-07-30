/**
 * /marketplaces — conexões multi-marketplace com ações reais:
 * validar credenciais, sincronizar agora, mapear canais.
 *
 * RLS garante isolamento por usuário. Credenciais permanecem em
 * `marketplace_connections.credentials` (JSONB) até a Fase 4 do roadmap
 * migrar para armazenamento criptografado.
 */
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Plus, Trash2, Store, ShieldCheck, RefreshCcw, Layers, Link2 } from "lucide-react";
import { PageHeader } from "@/components/page-parts";
import { useNotifications } from "@/lib/notifications";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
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
import {
  validateMarketplaceCredentials,
  syncMarketplaceConnection,
  listChannelsForConnection,
  saveChannelMappings,
} from "@/lib/marketplace-sync.functions";
import { AmazonConnectionTestButton } from "@/components/marketplaces/AmazonConnectionTestButton";

export const Route = createFileRoute("/_authenticated/marketplaces")({
  head: () => ({
    meta: [
      { title: "Marketplaces — NerTracker" },
      { name: "description", content: "Conecte e sincronize contas de e-commerce e marketplaces no NerTracker." },
      { property: "og:title", content: "Marketplaces — NerTracker" },
      { property: "og:description", content: "Conecte e sincronize contas de e-commerce e marketplaces no NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: MarketplacesPage,
});

function MarketplacesPage() {
  const qc = useQueryClient();
  const { notify } = useNotifications();
  const listFn = useServerFn(listMarketplaceConnections);
  const upsertFn = useServerFn(upsertMarketplaceConnection);
  const deleteFn = useServerFn(deleteMarketplaceConnection);
  const validateFn = useServerFn(validateMarketplaceCredentials);
  const syncFn = useServerFn(syncMarketplaceConnection);
  const listChannelsFn = useServerFn(listChannelsForConnection);
  const saveChannelsFn = useServerFn(saveChannelMappings);

  const { data = [] } = useQuery({ queryKey: ["marketplaces"], queryFn: () => listFn() });

  const [open, setOpen] = useState(false);
  const [platform, setPlatform] = useState<MarketplacePlatform>("woocommerce");
  const [label, setLabel] = useState("");
  const [creds, setCreds] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [channelDialog, setChannelDialog] = useState<{ id: string; label: string } | null>(null);
  const [channels, setChannels] = useState<Array<{ id: string; name: string; enabled: boolean }>>([]);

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

  async function handleValidate(id: string) {
    setBusyId(id);
    try {
      const res = await validateFn({ data: { connectionId: id } });
      if (res.ok) toast.success("Válida — credenciais aceitas");
      else toast.error(`Inválida — ${res.error ?? "verifique os campos"}`);
      qc.invalidateQueries({ queryKey: ["marketplaces"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha");
    } finally {
      setBusyId(null);
    }
  }

  async function handleSync(id: string) {
    setBusyId(id);
    try {
      const r = await syncFn({ data: { connectionId: id } });
      toast.success(
        `Sync ok — ${r.ordersNew} novos, ${r.ordersUpd} atualizados, ${r.productsNew + r.productsUpd} produtos.`,
      );
      if (r.ordersNew > 0) {
        const conn = data.find((c) => c.id === id);
        notify({
          title: `🛒 ${r.ordersNew} nova${r.ordersNew > 1 ? "s" : ""} venda${r.ordersNew > 1 ? "s" : ""}`,
          body: conn ? `${conn.platform} · ${conn.account_label}` : `${r.ordersNew} pedidos importados`,
          level: "success",
          href: "/vendas-mp",
        });
      }
      qc.invalidateQueries({ queryKey: ["marketplaces"] });
      qc.invalidateQueries({ queryKey: ["mp-metrics"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha na sync");
    } finally {
      setBusyId(null);
    }
  }

  async function openChannels(conn: { id: string; account_label: string }) {
    setChannelDialog({ id: conn.id, label: conn.account_label });
    try {
      const list = await listChannelsFn({ data: { connectionId: conn.id } });
      setChannels(list);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha ao carregar canais");
      setChannelDialog(null);
    }
  }

  async function persistChannels() {
    if (!channelDialog) return;
    try {
      await saveChannelsFn({ data: { connectionId: channelDialog.id, channels } });
      toast.success("Canais atualizados.");
      setChannelDialog(null);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Falha");
    }
  }

  const currentPlatform = MARKETPLACE_PLATFORMS.find((p) => p.id === platform)!;
  const byPlatform = MARKETPLACE_PLATFORMS.map((p) => ({
    ...p,
    connections: data.filter((d) => d.platform === p.id),
  }));

  return (
    <div>
      <PageHeader
        title="Marketplaces conectados"
        description="Conecte múltiplas contas por plataforma. Autorização única — as credenciais ficam salvas."
      />

      <div className="mb-6 flex justify-end gap-2">
        <Button variant="outline" asChild>
          <Link to="/marketplaces/connection-tests">Histórico de testes</Link>
        </Button>

        <Button
          onClick={() => {
            setPlatform("woocommerce");
            setCreds({});
            setOpen(true);
          }}
        >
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
              <div className="mb-2 flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => {
                    setPlatform(p.id);
                    setCreds({});
                    setLabel("");
                    setOpen(true);
                  }}
                >
                  <Link2 className="mr-1 h-3.5 w-3.5" /> Conectar {p.label}
                </Button>
                <Button asChild size="sm" variant="outline">
                  <Link to="/marketplaces/$platform" params={{ platform: p.id }}>
                    Ver KPIs
                  </Link>
                </Button>
              </div>
              {p.connections.length === 0 && (
                <p className="text-sm text-muted-foreground">
                  Nenhuma conta conectada. Clique em <b>Conectar {p.label}</b> para monitorar essa loja em tempo real.
                </p>
              )}
              {p.connections.map((c) => (
                <div
                  key={c.id}
                  className="rounded-md border border-border/60 bg-card/40 p-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{c.account_label}</div>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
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
                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busyId === c.id}
                      onClick={() => handleValidate(c.id)}
                    >
                      <ShieldCheck className="mr-1 h-3.5 w-3.5" /> Validar
                    </Button>
                    <Button
                      size="sm"
                      disabled={busyId === c.id}
                      onClick={() => handleSync(c.id)}
                    >
                      <RefreshCcw className="mr-1 h-3.5 w-3.5" /> Sincronizar
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => openChannels(c)}>
                      <Layers className="mr-1 h-3.5 w-3.5" /> Canais
                    </Button>
                    {c.platform === "amazon" && (
                      <AmazonConnectionTestButton connectionId={c.id} accountLabel={c.account_label} />
                    )}
                  </div>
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

      <Dialog open={!!channelDialog} onOpenChange={(o) => !o && setChannelDialog(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Canais / lojas — {channelDialog?.label}</DialogTitle>
          </DialogHeader>
          <div className="space-y-2">
            {channels.length === 0 && (
              <p className="text-sm text-muted-foreground">Nenhum canal disponível.</p>
            )}
            {channels.map((c, i) => (
              <label key={c.id} className="flex items-center gap-3 rounded border border-border/60 p-2 text-sm">
                <Checkbox
                  checked={c.enabled}
                  onCheckedChange={(v) => {
                    const copy = [...channels];
                    copy[i] = { ...c, enabled: !!v };
                    setChannels(copy);
                  }}
                />
                <span className="flex-1">{c.name}</span>
                <span className="font-mono text-xs text-muted-foreground">{c.id}</span>
              </label>
            ))}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setChannelDialog(null)}>
              Cancelar
            </Button>
            <Button onClick={persistChannels}>Salvar canais</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

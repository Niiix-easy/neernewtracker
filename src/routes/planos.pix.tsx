import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { fallback, zodValidator } from "@tanstack/zod-adapter";
import { z } from "zod";
import { useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Copy, CheckCircle2, Clock, XCircle } from "lucide-react";
import { buildPixBrCode } from "@/lib/pix-brcode";
import {
  PIX_KEY,
  PIX_KEY_TYPE,
  PIX_MERCHANT_NAME,
  PIX_MERCHANT_CITY,
  createPixRequest,
  listMyPixRequests,
  cancelMyPixRequest,
} from "@/lib/pix-payments.functions";
import { PixEventsTimeline } from "@/components/pix/pix-events-timeline";
import { listPublicPlans } from "@/lib/subscription-plans.functions";

const searchSchema = z.object({
  plan: fallback(z.string(), "").default(""),
});

export const Route = createFileRoute("/planos/pix")({
  head: () => ({
    meta: [
      { title: "Pagamento via PIX — NerTracker" },
      {
        name: "description",
        content:
          "Pague sua assinatura por PIX à vista e envie o comprovante para liberação imediata pela nossa equipe.",
      },
      { property: "og:title", content: "Pagamento via PIX — NerTracker" },
      { property: "og:description", content: "Assine por PIX à vista com liberação manual pela equipe NerTracker." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  validateSearch: zodValidator(searchSchema),
  component: PixCheckoutPage,
});

type Plan = {
  id: string;
  slug: string;
  name: string;
  price_cents: number;
  currency: string;
  interval: string;
};

const fmtBRL = (cents: number) =>
  (cents / 100).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string; icon: React.ReactNode }> = {
    pending: { label: "Aguardando aprovação", cls: "bg-yellow-500/15 text-yellow-600", icon: <Clock className="h-3 w-3" /> },
    approved: { label: "Aprovado", cls: "bg-primary/15 text-primary", icon: <CheckCircle2 className="h-3 w-3" /> },
    rejected: { label: "Recusado", cls: "bg-destructive/15 text-destructive", icon: <XCircle className="h-3 w-3" /> },
    canceled: { label: "Cancelado", cls: "bg-muted text-muted-foreground", icon: <XCircle className="h-3 w-3" /> },
  };
  const s = map[status] ?? map.pending;
  return <Badge className={`gap-1 ${s.cls}`}>{s.icon} {s.label}</Badge>;
}

function PixCheckoutPage() {
  const { plan: planSlug } = Route.useSearch();
  const navigate = useNavigate({ from: "/planos/pix" });
  const qc = useQueryClient();

  const listPlansFn = useServerFn(listPublicPlans);
  const listMyFn = useServerFn(listMyPixRequests);
  const createFn = useServerFn(createPixRequest);
  const cancelFn = useServerFn(cancelMyPixRequest);

  const { data: plans } = useQuery({
    queryKey: ["public-plans"],
    queryFn: () => listPlansFn() as Promise<Plan[]>,
  });

  const { data: myRequests, isLoading: loadingMine } = useQuery({
    queryKey: ["my-pix-requests"],
    queryFn: () => listMyFn(),
    refetchInterval: 15_000,
  });

  const selectedPlan = useMemo(() => {
    if (!plans) return null;
    return plans.find((p) => p.slug === planSlug) ?? plans[0] ?? null;
  }, [plans, planSlug]);

  const [txid, setTxid] = useState("");
  const [payerName, setPayerName] = useState("");
  const [comprovanteUrl, setComprovanteUrl] = useState("");
  const [note, setNote] = useState("");

  const brCode = useMemo(() => {
    if (!selectedPlan) return "";
    return buildPixBrCode({
      pixKey: PIX_KEY,
      merchantName: PIX_MERCHANT_NAME,
      merchantCity: PIX_MERCHANT_CITY,
      amountCents: selectedPlan.price_cents,
      txid: `NT${selectedPlan.slug.replace(/[^A-Za-z0-9]/g, "").slice(0, 18).toUpperCase()}`,
      description: `NerTracker ${selectedPlan.name}`,
    });
  }, [selectedPlan]);

  const qrImgSrc = brCode
    ? `https://api.qrserver.com/v1/create-qr-code/?size=280x280&data=${encodeURIComponent(brCode)}`
    : "";

  const create = useMutation({
    mutationFn: async () => {
      if (!selectedPlan) throw new Error("Escolha um plano");
      return createFn({
        data: {
          planSlug: selectedPlan.slug,
          amountCents: selectedPlan.price_cents,
          txid: txid.trim() || undefined,
          payerName: payerName.trim() || undefined,
          comprovanteUrl: comprovanteUrl.trim() || undefined,
          note: note.trim() || undefined,
        },
      });
    },
    onSuccess: () => {
      toast.success("Solicitação enviada. Aguarde a aprovação.");
      setTxid("");
      setPayerName("");
      setComprovanteUrl("");
      setNote("");
      qc.invalidateQueries({ queryKey: ["my-pix-requests"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const cancel = useMutation({
    mutationFn: (id: string) => cancelFn({ data: { id } }),
    onSuccess: () => {
      toast.success("Solicitação cancelada");
      qc.invalidateQueries({ queryKey: ["my-pix-requests"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  async function copy(text: string, label = "Copiado") {
    try {
      await navigator.clipboard.writeText(text);
      toast.success(label);
    } catch {
      toast.error("Falha ao copiar");
    }
  }

  return (
    <div className="mx-auto max-w-4xl p-4 sm:p-6">
      <h1 className="text-2xl font-bold mb-1">Pagamento via PIX</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Pague com PIX à vista. A equipe confere o extrato e libera sua assinatura em minutos.
      </p>

      {plans && plans.length > 1 && (
        <Card className="mb-4">
          <CardContent className="flex flex-wrap gap-2 p-4">
            {plans.map((p) => (
              <Button
                key={p.slug}
                size="sm"
                variant={selectedPlan?.slug === p.slug ? "default" : "outline"}
                onClick={() => navigate({ search: { plan: p.slug } })}
              >
                {p.name} · {fmtBRL(p.price_cents)}
              </Button>
            ))}
          </CardContent>
        </Card>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <CardHeader><CardTitle className="text-base">1. Pague o PIX</CardTitle></CardHeader>
          <CardContent className="space-y-3 text-sm">
            {selectedPlan ? (
              <>
                <div className="rounded-md bg-muted p-3">
                  <div className="text-xs text-muted-foreground">Plano</div>
                  <div className="font-medium">{selectedPlan.name}</div>
                  <div className="mt-1 text-lg font-bold">{fmtBRL(selectedPlan.price_cents)}</div>
                </div>

                {qrImgSrc && (
                  <div className="flex justify-center rounded-md border p-3 bg-background">
                    <img
                      src={qrImgSrc}
                      alt="QR Code PIX"
                      width={220}
                      height={220}
                      className="rounded"
                    />
                  </div>
                )}

                <div>
                  <div className="mb-1 text-xs text-muted-foreground">PIX Copia-e-Cola</div>
                  <div className="flex gap-1">
                    <Input readOnly value={brCode} className="font-mono text-xs" />
                    <Button size="icon" variant="outline" onClick={() => copy(brCode, "Código PIX copiado")}>
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <div>
                  <div className="mb-1 text-xs text-muted-foreground">Chave PIX ({PIX_KEY_TYPE})</div>
                  <div className="flex gap-1">
                    <Input readOnly value={PIX_KEY} className="font-mono" />
                    <Button size="icon" variant="outline" onClick={() => copy(PIX_KEY, "Chave PIX copiada")}>
                      <Copy className="h-4 w-4" />
                    </Button>
                  </div>
                </div>

                <p className="text-xs text-muted-foreground">
                  Beneficiário: {PIX_MERCHANT_NAME} · Cidade: {PIX_MERCHANT_CITY}
                </p>
              </>
            ) : (
              <p className="text-muted-foreground">Selecione um plano para gerar o PIX.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader><CardTitle className="text-base">2. Envie o comprovante</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            <div>
              <label className="text-xs text-muted-foreground">Nome do pagador (opcional)</label>
              <Input value={payerName} onChange={(e) => setPayerName(e.target.value)} maxLength={160} />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">ID da transação (E2E / txid)</label>
              <Input
                value={txid}
                onChange={(e) => setTxid(e.target.value)}
                placeholder="Ex.: E00038166..."
                maxLength={120}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Link do comprovante (opcional)</label>
              <Input
                value={comprovanteUrl}
                onChange={(e) => setComprovanteUrl(e.target.value)}
                placeholder="https://…"
                maxLength={1000}
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground">Observação (opcional)</label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} rows={3} />
            </div>
            <Button
              className="w-full"
              onClick={() => create.mutate()}
              disabled={!selectedPlan || create.isPending}
            >
              {create.isPending ? "Enviando…" : "Enviar solicitação"}
            </Button>
            <p className="text-xs text-muted-foreground">
              A liberação é feita manualmente pela equipe após conferência no extrato bancário.
              Você recebe uma notificação assim que for aprovada.
            </p>
          </CardContent>
        </Card>
      </div>

      <Card className="mt-6">
        <CardHeader><CardTitle className="text-base">Minhas solicitações</CardTitle></CardHeader>
        <CardContent className="p-0">
          {loadingMine ? (
            <div className="p-4 text-sm text-muted-foreground">Carregando…</div>
          ) : !myRequests?.length ? (
            <div className="p-4 text-sm text-muted-foreground">Nenhuma solicitação ainda.</div>
          ) : (
            <div className="divide-y">
              {myRequests.map((r) => (
                <div key={r.id} className="p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-3">
                    <div className="flex-1 min-w-[200px]">
                      <div className="font-medium">{r.plan_slug} · {fmtBRL(r.amount_cents)}</div>
                      <div className="text-xs text-muted-foreground">
                        {new Date(r.created_at).toLocaleString("pt-BR")}
                        {r.txid ? ` · txid ${r.txid}` : ""}
                      </div>
                      {r.decision_note && (
                        <div className="mt-1 text-xs italic">Nota da equipe: {r.decision_note}</div>
                      )}
                    </div>
                    <StatusBadge status={r.status} />
                    {r.status === "pending" && (
                      <Button size="sm" variant="ghost" onClick={() => cancel.mutate(r.id)}>
                        Cancelar
                      </Button>
                    )}
                  </div>
                  <details className="mt-3 group" data-testid={`pix-history-toggle-${r.id}`}>
                    <summary className="cursor-pointer text-xs text-primary hover:underline select-none">
                      Ver histórico e próximo passo
                    </summary>
                    <div className="mt-3">
                      <PixEventsTimeline
                        requestId={r.id}
                        refetchInterval={r.status === "pending" ? 15_000 : false}
                      />
                    </div>
                  </details>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { PageHeader } from "@/components/page-parts";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Copy, Share2, Users } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/convidar")({
  head: () => ({ meta: [{ title: "Convidar amigos — NerTracker" }] }),
  component: ConvidarPage,
});

function ConvidarPage() {
  const [uid, setUid] = useState<string | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setUid(data.user?.id ?? null));
  }, []);

  const link = useMemo(() => {
    if (typeof window === "undefined" || !uid) return "";
    const code = uid.replace(/-/g, "").slice(0, 10);
    return `${window.location.origin}/?ref=${code}`;
  }, [uid]);

  const shareMsg = `Estou usando o NerTracker para rastrear UTM, atribuição e ROAS em tempo real. Entra pelo meu convite: ${link}`;

  async function copy() {
    if (!link) return;
    await navigator.clipboard.writeText(link);
    toast.success("Link copiado!");
  }
  async function share() {
    if (!link) return;
    if (navigator.share) {
      try {
        await navigator.share({ title: "NerTracker", text: shareMsg, url: link });
      } catch { /* cancelado */ }
    } else {
      await copy();
    }
  }

  return (
    <div>
      <PageHeader
        title="Convide amigos"
        description="Envie seu link personalizado e ajude outros infoprodutores a rastrearem seu ROAS."
      />

      <Card className="mb-4">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Users className="h-5 w-5 text-primary" /> Seu link de indicação
          </CardTitle>
          <CardDescription>
            Compartilhe onde quiser: WhatsApp, Instagram, e-mail. Quem entrar por esse link fica marcado como sua indicação.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="flex gap-2">
            <Input readOnly value={link || "Gerando…"} className="font-mono text-xs" />
            <Button onClick={copy} variant="outline">
              <Copy className="mr-2 h-4 w-4" /> Copiar
            </Button>
            <Button onClick={share}>
              <Share2 className="mr-2 h-4 w-4" /> Compartilhar
            </Button>
          </div>
          <div className="grid gap-2 md:grid-cols-3">
            <Button asChild variant="outline">
              <a
                href={`https://wa.me/?text=${encodeURIComponent(shareMsg)}`}
                target="_blank"
                rel="noreferrer"
              >
                WhatsApp
              </a>
            </Button>
            <Button asChild variant="outline">
              <a
                href={`https://t.me/share/url?url=${encodeURIComponent(link)}&text=${encodeURIComponent("Rastreie ROAS em tempo real com o NerTracker")}`}
                target="_blank"
                rel="noreferrer"
              >
                Telegram
              </a>
            </Button>
            <Button asChild variant="outline">
              <a
                href={`mailto:?subject=${encodeURIComponent("Convite NerTracker")}&body=${encodeURIComponent(shareMsg)}`}
              >
                E-mail
              </a>
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Como funciona</CardTitle>
        </CardHeader>
        <CardContent className="text-sm text-muted-foreground space-y-2">
          <p>• O código da sua indicação (<code className="font-mono text-foreground">?ref=</code>) fica salvo no navegador do convidado por 30 dias.</p>
          <p>• Quando ele criar a conta, a origem da indicação é armazenada junto ao cadastro.</p>
          <p>• Você poderá acompanhar suas indicações no relatório assim que a primeira for confirmada.</p>
        </CardContent>
      </Card>
    </div>
  );
}

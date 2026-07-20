/**
 * Botão personalizado para instalar o NerTracker como PWA.
 * Aparece somente quando o browser expõe `beforeinstallprompt` (Chrome/Edge/Android).
 * Em iOS Safari, mostra dica com instruções para "Adicionar à Tela de Início".
 */
import { useEffect, useState } from "react";
import { Download, Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";

type BIPEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

export function PwaInstallButton({ variant = "outline" }: { variant?: "outline" | "default" | "ghost" }) {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      // @ts-expect-error iOS Safari
      window.navigator.standalone === true;
    if (standalone) setInstalled(true);

    const ua = window.navigator.userAgent.toLowerCase();
    if (/iphone|ipad|ipod/.test(ua) && !/crios|fxios/.test(ua)) setIsIos(true);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BIPEvent);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      toast.success("NerTracker instalado com sucesso");
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (installed) return null;

  if (isIos && !deferred) {
    return (
      <Button
        variant={variant}
        size="sm"
        onClick={() =>
          toast.info("Instalar NerTracker no iPhone", {
            description: "Toque em Compartilhar e depois em “Adicionar à Tela de Início”.",
            icon: <Share className="h-4 w-4" />,
            duration: 6000,
          })
        }
      >
        <Download className="mr-2 h-4 w-4" /> Instalar NerTracker
      </Button>
    );
  }

  if (!deferred) return null;

  return (
    <Button
      variant={variant}
      size="sm"
      onClick={async () => {
        try {
          await deferred.prompt();
          const { outcome } = await deferred.userChoice;
          if (outcome === "accepted") toast.success("Instalação iniciada");
          else toast.message("Instalação cancelada");
        } catch (e) {
          toast.error("Não foi possível instalar", { description: (e as Error).message });
        } finally {
          setDeferred(null);
        }
      }}
    >
      <Download className="mr-2 h-4 w-4" /> Instalar NerTracker
    </Button>
  );
}

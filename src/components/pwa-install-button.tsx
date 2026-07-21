/**
 * Botão personalizado para instalar o app como PWA.
 *
 * - Escuta `beforeinstallprompt` (Chrome/Edge/Android) e usa o prompt nativo.
 * - Em iOS Safari, mostra dica com instruções de "Adicionar à Tela de Início".
 * - Fallback: mesmo depois que o `beforeinstallprompt` já foi disparado
 *   (uma navegação limpa a referência para o evento), mantemos o CTA visível
 *   usando um flag persistido em localStorage. Ao clicar sem prompt ativo,
 *   mostramos instruções manuais para o browser atual.
 * - Nome do app é dinâmico via `getPwaSettings`.
 */
import { useEffect, useState } from "react";
import { Share } from "lucide-react";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { getPwaSettings } from "@/lib/pwa-settings.functions";
import neroLogo from "@/assets/nero-logo.png.asset.json";

function LogoIcon({ className = "mr-2 h-4 w-4" }: { className?: string }) {
  return <img src={neroLogo.url} alt="" aria-hidden className={className + " object-contain"} />;
}

type BIPEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

const PROMPT_SEEN_KEY = "pwa-prompt-seen";
const DEFAULT_NAME = "NerTracker";

function readPromptSeen(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(PROMPT_SEEN_KEY) === "1";
  } catch {
    return false;
  }
}

function markPromptSeen() {
  try {
    window.localStorage.setItem(PROMPT_SEEN_KEY, "1");
  } catch { /* noop */ }
}

function clearPromptSeen() {
  try {
    window.localStorage.removeItem(PROMPT_SEEN_KEY);
  } catch { /* noop */ }
}

export function PwaInstallButton({
  variant = "outline",
}: { variant?: "outline" | "default" | "ghost" }) {
  const [deferred, setDeferred] = useState<BIPEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [promptSeen, setPromptSeen] = useState(false);
  const [appName, setAppName] = useState(DEFAULT_NAME);
  const getPwa = useServerFn(getPwaSettings);

  useEffect(() => {
    let cancelled = false;
    getPwa()
      .then((s) => { if (!cancelled) setAppName(s.name || DEFAULT_NAME); })
      .catch(() => { /* usa default */ });
    return () => { cancelled = true; };
  }, [getPwa]);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const standalone =
      window.matchMedia?.("(display-mode: standalone)").matches ||
      // @ts-expect-error iOS Safari
      window.navigator.standalone === true;
    if (standalone) {
      setInstalled(true);
      clearPromptSeen();
      return;
    }

    setPromptSeen(readPromptSeen());

    const ua = window.navigator.userAgent.toLowerCase();
    if (/iphone|ipad|ipod/.test(ua) && !/crios|fxios/.test(ua)) setIsIos(true);

    const onPrompt = (e: Event) => {
      e.preventDefault();
      setDeferred(e as BIPEvent);
      markPromptSeen();
      setPromptSeen(true);
    };
    const onInstalled = () => {
      setInstalled(true);
      setDeferred(null);
      clearPromptSeen();
      toast.success(`${appName} instalado com sucesso`);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, [appName]);

  if (installed) return null;

  const label = `Instalar ${appName}`;

  // iOS Safari: sempre mostra dica manual persistente (sem prompt nativo).
  if (isIos && !deferred) {
    return (
      <>
        <Button
          variant={variant}
          size="sm"
          data-testid="pwa-install-button"
          data-pwa-mode="ios"
          onClick={() => {
            markPromptSeen();
            setPromptSeen(true);
            const el = document.getElementById("pwa-ios-instructions");
            el?.scrollIntoView({ behavior: "smooth", block: "center" });
          }}
        >
          <Download className="mr-2 h-4 w-4" /> {label}
        </Button>
        <div
          id="pwa-ios-instructions"
          data-testid="pwa-ios-instructions"
          className="fixed bottom-4 left-1/2 z-50 w-[min(92vw,420px)] -translate-x-1/2 rounded-xl border bg-background/95 p-4 text-sm shadow-lg backdrop-blur"
        >
          <div className="flex items-start gap-3">
            <Share className="h-5 w-5 shrink-0 text-primary" />
            <div className="flex-1">
              <div className="font-semibold">Instalar {appName} no iPhone/iPad</div>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-muted-foreground">
                <li>Toque no ícone <b>Compartilhar</b> na barra do Safari.</li>
                <li>Escolha <b>Adicionar à Tela de Início</b>.</li>
                <li>Confirme tocando em <b>Adicionar</b>.</li>
              </ol>
            </div>
            <button
              aria-label="Fechar"
              className="text-xs text-muted-foreground hover:text-foreground"
              onClick={() => {
                const el = document.getElementById("pwa-ios-instructions");
                if (el) el.style.display = "none";
              }}
            >
              ✕
            </button>
          </div>
        </div>
      </>
    );
  }

  // Prompt nativo disponível.
  if (deferred) {
    return (
      <Button
        variant={variant}
        size="sm"
        data-testid="pwa-install-button"
        data-pwa-mode="native"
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
        <Download className="mr-2 h-4 w-4" /> {label}
      </Button>
    );
  }

  // Fallback: prompt já passou nesta sessão/navegação anterior, mas o app
  // ainda não foi instalado. Continuamos mostrando o CTA e explicamos como
  // recuperar o prompt no menu do browser.
  // Fallback: sempre visível — se o prompt nativo ainda não disparou (ou o
  // browser não expõe beforeinstallprompt, ex.: iframe/preview), mostramos
  // instruções manuais. Isso garante que o CTA nunca "some" da landing page.
  return (
    <Button
      variant={variant}
      size="sm"
      data-testid="pwa-install-button"
      data-pwa-mode={promptSeen ? "fallback" : "hint"}
      onClick={() =>
        toast.info(`Instalar ${appName}`, {
          description:
            "Abra o menu do navegador (⋮ ou ⋯) e escolha “Instalar app” ou “Adicionar à Tela de Início”. No iPhone/iPad, use o botão Compartilhar do Safari.",
          icon: <Download className="h-4 w-4" />,
          duration: 8000,
        })
      }
    >
      <Download className="mr-2 h-4 w-4" /> {label}
    </Button>
  );
}

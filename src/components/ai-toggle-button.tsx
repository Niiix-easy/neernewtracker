import { Sparkles, SparklesIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAiEnabled } from "@/hooks/use-ai-enabled";

export function AiToggleButton() {
  const ai = useAiEnabled();
  if (ai.loading) return null;
  const globallyOff = !ai.globalEnabled;
  const active = ai.userEnabled && ai.globalEnabled;
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={() => ai.setUserEnabled(!ai.userEnabled)}
      disabled={globallyOff}
      title={
        globallyOff
          ? "IA desativada pelo administrador"
          : active
            ? "IA ativa — clique para desativar"
            : "IA desativada — clique para ativar"
      }
      className="gap-1"
    >
      {active ? (
        <Sparkles className="h-4 w-4 text-primary" />
      ) : (
        <SparklesIcon className="h-4 w-4 text-muted-foreground opacity-60" />
      )}
      <span className="hidden text-xs sm:inline">IA {active ? "on" : "off"}</span>
    </Button>
  );
}

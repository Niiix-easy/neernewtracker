/**
 * Tutorial de uso por módulo.
 *
 * Renderizado uma única vez no layout autenticado: resolve o conteúdo pela
 * rota atual (`src/lib/module-tutorials.ts`) e memoriza aberto/fechado por
 * módulo no localStorage.
 */
import { useEffect, useState } from "react";
import { useRouterState } from "@tanstack/react-router";
import { GraduationCap, ChevronDown, ChevronUp } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useI18n } from "@/lib/i18n";
import { tutorialForPath, tutorialStorageKey } from "@/lib/module-tutorials";

export function ModuleTutorial() {
  const { t } = useI18n();
  const pathname = useRouterState({ select: (s) => s.location.pathname });
  const tutorial = tutorialForPath(pathname);
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!tutorial) return;
    try {
      setOpen(localStorage.getItem(tutorialStorageKey(tutorial.path)) !== "0");
    } catch {
      setOpen(true);
    }
  }, [tutorial?.path, tutorial]);

  if (!tutorial) return null;

  const toggle = () => {
    const next = !open;
    setOpen(next);
    try {
      localStorage.setItem(tutorialStorageKey(tutorial.path), next ? "1" : "0");
    } catch {
      /* ignore */
    }
  };

  return (
    <Card className="mb-4 border-primary/30 bg-primary/5" data-testid="module-tutorial">
      <CardHeader className="flex flex-row items-center justify-between gap-2 space-y-0 py-3">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <GraduationCap className="h-4 w-4 text-primary" />
          {t("tutorial.title")} · {tutorial.title}
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={toggle} className="gap-1 text-xs">
          {open ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          {open ? t("tutorial.hide") : t("tutorial.show")}
        </Button>
      </CardHeader>
      {open && (
        <CardContent className="space-y-2 pb-4 text-sm">
          <p className="text-muted-foreground">{tutorial.goal}</p>
          <ol className="ml-4 list-decimal space-y-1">
            {tutorial.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {tutorial.tip && (
            <p className="rounded-md bg-background/70 p-2 text-xs text-muted-foreground">💡 {tutorial.tip}</p>
          )}
        </CardContent>
      )}
    </Card>
  );
}

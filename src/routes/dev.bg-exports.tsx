/**
 * Harness de desenvolvimento/E2E: renderiza o painel de exportações em
 * segundo plano isolado, sem depender de sessão, PIX ou dados remotos.
 * Fora de `dev` a rota não expõe nada.
 */
import { createFileRoute } from "@tanstack/react-router";
import { BackgroundExportsPanel } from "@/components/background-export-scheduler";

export const Route = createFileRoute("/dev/bg-exports")({
  component: DevBgExports,
  head: () => ({
    meta: [
      { title: "Harness de exportações | NeerTracker" },
      {
        name: "description",
        content:
          "Ambiente interno de desenvolvimento para validar o painel de exportações em segundo plano do NeerTracker.",
      },
      { name: "robots", content: "noindex, nofollow" },
      { property: "og:type", content: "website" },
      { property: "og:title", content: "Harness de exportações | NeerTracker" },
      {
        property: "og:description",
        content: "Ambiente interno para validar o painel de exportações em segundo plano.",
      },
      { name: "twitter:card", content: "summary" },
    ],
  }),
});

function DevBgExports() {
  const csvDelay = Number(
    typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("csvDelay") : 0,
  ) || 0;

  if (!import.meta.env.DEV) {
    return (
      <main className="p-6">
        <h1 className="text-lg font-semibold">Indisponível</h1>
        <p className="text-sm text-muted-foreground">Esta página existe apenas em desenvolvimento.</p>
      </main>
    );
  }

  return (
    <main className="p-6 space-y-4 max-w-3xl mx-auto">
      <h1 className="text-lg font-semibold">Harness · Exportações em segundo plano</h1>
      <BackgroundExportsPanel csvChunkDelayMs={csvDelay} />
    </main>
  );
}

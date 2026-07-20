/**
 * Manifesto PWA dinâmico. Reflete nome/ícone/cores configurados pelo admin
 * em `pwa_settings`. Servido em `/api/public/pwa-manifest` e referenciado
 * pelo `<link rel="manifest">` no root.
 */
import { createFileRoute } from "@tanstack/react-router";
import { getPwaSettings } from "@/lib/pwa-settings.functions";

export const Route = createFileRoute("/api/public/pwa-manifest")({
  server: {
    handlers: {
      GET: async () => {
        const s = await getPwaSettings();
        const manifest = {
          id: "/",
          name: s.name,
          short_name: s.short_name,
          description: s.description,
          lang: "pt-BR",
          dir: "ltr",
          start_url: "/",
          scope: "/",
          display: "standalone",
          display_override: ["standalone", "minimal-ui"],
          orientation: "portrait",
          background_color: s.background_color,
          theme_color: s.theme_color,
          categories: ["business", "productivity", "finance"],
          icons: [
            { src: s.icon_url, sizes: "192x192", type: "image/png", purpose: "any" },
            { src: s.icon_url, sizes: "512x512", type: "image/png", purpose: "any" },
            { src: s.icon_url, sizes: "192x192", type: "image/png", purpose: "maskable" },
            { src: s.icon_url, sizes: "512x512", type: "image/png", purpose: "maskable" },
          ],
          shortcuts: [
            { name: "Resumo", url: "/resumo", description: "Dashboard consolidado" },
            { name: "Vendas", url: "/vendas", description: "Últimas vendas rastreadas" },
            { name: "Assinatura", url: "/assinatura", description: "Plano e histórico" },
          ],
        };
        return new Response(JSON.stringify(manifest), {
          headers: {
            "content-type": "application/manifest+json; charset=utf-8",
            "cache-control": "public, max-age=60",
          },
        });
      },
    },
  },
});

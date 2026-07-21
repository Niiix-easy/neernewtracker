/**
 * SSE tick para /admin/planos.
 *
 * Emite apenas ticks (sem dados sensíveis). O cliente autenticado revalida
 * `getPlanSyncState` / `listPlanHistory` a cada tick. Fallback para polling
 * quando EventSource não estiver disponível ou a conexão fechar.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/plans-sync-stream")({
  server: {
    handlers: {
      GET: async () => {
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          start(controller) {
            let closed = false;
            const send = (event: string, data: unknown) => {
              if (closed) return;
              try {
                controller.enqueue(
                  encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`),
                );
              } catch {
                closed = true;
              }
            };
            send("hello", { at: Date.now() });
            const tick = setInterval(() => send("tick", { at: Date.now() }), 4_000);
            const beat = setInterval(() => send("heartbeat", { at: Date.now() }), 15_000);
            const cleanup = () => {
              closed = true;
              clearInterval(tick);
              clearInterval(beat);
              try {
                controller.close();
              } catch {
                /* noop */
              }
            };
            setTimeout(cleanup, 10 * 60 * 1000);
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            connection: "keep-alive",
            "x-accel-buffering": "no",
          },
        });
      },
    },
  },
});

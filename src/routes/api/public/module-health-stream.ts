/**
 * SSE tick para /admin/module-health.
 *
 * Não transmite dados sensíveis — apenas emite ticks para o cliente
 * revalidar a listagem via server function autenticada.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/module-health-stream")({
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
            const tick = setInterval(() => send("tick", { at: Date.now() }), 8_000);
            const beat = setInterval(() => send("heartbeat", { at: Date.now() }), 15_000);
            const cleanup = () => {
              closed = true;
              clearInterval(tick);
              clearInterval(beat);
              try { controller.close(); } catch { /* noop */ }
            };
            setTimeout(cleanup, 10 * 60 * 1000);
          },
        });
        return new Response(stream, {
          headers: {
            "content-type": "text/event-stream",
            "cache-control": "no-cache, no-transform",
            "connection": "keep-alive",
            "x-accel-buffering": "no",
          },
        });
      },
    },
  },
});

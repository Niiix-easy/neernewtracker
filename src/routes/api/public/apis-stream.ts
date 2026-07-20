/**
 * SSE stream para o dashboard /admin/apis.
 *
 * Emite ticks periódicos (`event: tick`) para que o cliente reexecute
 * a bateria de checks em tempo real. Mantém heartbeat a cada 15s para
 * evitar timeouts em proxies. É público apenas para eliminar a fricção
 * de auth via EventSource — nenhum dado sensível é transmitido.
 */
import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/public/apis-stream")({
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
            const tick = setInterval(() => send("tick", { at: Date.now() }), 10_000);
            const beat = setInterval(() => send("heartbeat", { at: Date.now() }), 15_000);

            const cleanup = () => {
              closed = true;
              clearInterval(tick);
              clearInterval(beat);
              try { controller.close(); } catch { /* noop */ }
            };
            // Auto-close após 10 min para reciclar conexões long-lived.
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

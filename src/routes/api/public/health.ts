import { createFileRoute } from "@tanstack/react-router";
import { overallStatus, scanHealth, deliveryHealth, buildHealthPayload, httpStatusFor } from "@/lib/security-health";

export const Route = createFileRoute("/api/public/health")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const correlationId = request.headers.get("x-correlation-id") || crypto.randomUUID();
        
        // Mock de dados para o health check público (visto que o banco pode não estar acessível sem auth em alguns contextos)
        // Em uma implementação real, leríamos do banco aqui.
        const modules = [
          scanHealth({ lastRunAt: new Date().toISOString(), lastRunStatus: "success", remainingFindings: 0 }),
          deliveryHealth({ total: 100, sent: 100, failed: 0, pending: 0, exhausted: 0 })
        ];

        const payload = buildHealthPayload(modules, correlationId);
        const status = overallStatus(modules);

        return new Response(JSON.stringify(payload), {
          status: httpStatusFor(status),
          headers: {
            "Content-Type": "application/json",
            "Cache-Control": "no-store",
            "X-Correlation-ID": correlationId
          }
        });
      }
    }
  }
});

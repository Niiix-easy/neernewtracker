/**
 * Stub server-side de `/api/admin/audit`.
 * Ver `/src/routes/api/admin/users.ts` para o padrão.
 */
import { createFileRoute } from "@tanstack/react-router";

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data, null, 2), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function isAdmin(request: Request): boolean {
  const token = request.headers.get("x-admin-token");
  return !!token && token === (process.env.WEBHOOKS_ADMIN_TOKEN ?? "dev-admin-token");
}

export const Route = createFileRoute("/api/admin/audit")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isAdmin(request)) return json(401, { error: "unauthorized" });
        return json(200, {
          note: "Persistência local (mock). Ative o Cloud para ler de public.audit_log.",
          entries: [],
        });
      },
    },
  },
});

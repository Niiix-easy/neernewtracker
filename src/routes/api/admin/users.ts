/**
 * Stub server-side de `/api/admin/users`.
 *
 * Sem Cloud, a persistência de usuários vive no `localStorage` de cada
 * admin; o worker não tem acesso. Este endpoint devolve um esqueleto
 * documentando o contrato — quando o Cloud for ativado, aqui vira uma
 * leitura em `public.profiles` com RLS `has_role(auth.uid(), 'admin')`.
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

export const Route = createFileRoute("/api/admin/users")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isAdmin(request)) return json(401, { error: "unauthorized" });
        return json(200, {
          note: "Persistência local (mock). Ative o Cloud para ler de public.profiles.",
          users: [],
        });
      },
    },
  },
});

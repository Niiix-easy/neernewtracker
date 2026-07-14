/**
 * Documentação das APIs administrativas.
 *
 * Sem Cloud não há como devolver os dados reais (audit + users vivem em
 * `localStorage` do navegador de cada admin). Este endpoint devolve o
 * esquema/curl esperado para quando o Cloud for ativado e essas rotas
 * passarem a ler das tabelas com RLS `has_role(auth.uid(), 'admin')`.
 *
 * Protegido por `x-admin-token` até chegarmos ao servidor real.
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

const ROUTES = [
  {
    id: "users.list",
    method: "GET",
    path: "/api/admin/users",
    description: "Lista usuários cadastrados.",
    requires: "x-admin-token + (futuro) sessão Supabase com role=admin",
    response: {
      users: [
        { id: "uuid", name: "string", email: "string", role: "admin|user", createdAt: "ISO" },
      ],
    },
  },
  {
    id: "users.updateRole",
    method: "PATCH",
    path: "/api/admin/users/:id/role",
    description: "Altera role de um usuário (audit log é gerado).",
    body: { role: "admin|user" },
  },
  {
    id: "audit.list",
    method: "GET",
    path: "/api/admin/audit",
    description: "Lista entradas do log de auditoria (paginado).",
    query: { page: "number", pageSize: "number" },
  },
  {
    id: "webhooks.inspect",
    method: "GET",
    path: "/api/public/webhooks/:provider",
    description: "Inspeção de logs e requisições falhas (admin).",
  },
  {
    id: "webhooks.reprocess",
    method: "POST",
    path: "/api/public/webhooks/:provider?action=reprocess&id=<failedId>",
    description: "Reprocessa uma requisição falha preservando idempotência.",
  },
];

export const Route = createFileRoute("/api/admin/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        if (!isAdmin(request)) return json(401, { error: "unauthorized" });
        return json(200, {
          service: "neertracker-admin",
          persistence: "client-only (localStorage) até Lovable Cloud ser ativado",
          routes: ROUTES,
        });
      },
    },
  },
});

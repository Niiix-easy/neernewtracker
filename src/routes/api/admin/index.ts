/**
 * `/api/admin` — índice das rotas administrativas.
 * Guardado pelo mesmo middleware das demais rotas admin.
 */
import { createFileRoute } from "@tanstack/react-router";
import { denyIfNotAdmin, jsonResponse } from "@/lib/admin-auth.server";

const ROUTES = [
  {
    id: "users.list",
    method: "GET",
    path: "/api/admin/users",
    description: "Lista usuários (stub — vive em localStorage sem Cloud).",
  },
  {
    id: "users.updateRole",
    method: "PATCH",
    path: "/api/admin/users",
    description: "Altera role (stub 501 até Cloud ativar).",
  },
  {
    id: "audit.list",
    method: "GET",
    path: "/api/admin/audit?page=1&pageSize=50",
    description: "Lista log de auditoria paginado.",
  },
  {
    id: "webhooks.inspect",
    method: "GET",
    path: "/api/public/webhooks/:provider",
    description: "Inspeção de logs e falhas (requer admin).",
  },
  {
    id: "webhooks.reprocess",
    method: "POST",
    path: "/api/public/webhooks/:provider?action=reprocess&id=<failedId>",
    description: "Reprocessa uma requisição falha preservando idempotência (requer admin).",
  },
];

export const Route = createFileRoute("/api/admin/")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const deny = denyIfNotAdmin(request);
        if (deny) return deny;
        return jsonResponse(200, {
          service: "neertracker-admin",
          auth: {
            schemes: [
              "Authorization: Bearer <token>.<hmac>  (HS256, ADMIN_SIGNING_SECRET)",
              "X-Admin-Token: <shared-secret>        (WEBHOOKS_ADMIN_TOKEN)",
            ],
            responses: { missing: 401, invalid: 403, ok: 200 },
          },
          persistence: "client-only (localStorage) até Lovable Cloud ser ativado",
          routes: ROUTES,
        });
      },
    },
  },
});

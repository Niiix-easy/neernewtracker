/**
 * `/api/admin/users` — server-side.
 * Sem Cloud, a persistência real vive no localStorage do navegador.
 * Este endpoint devolve o contrato e valida autorização admin no server.
 * Quando o Cloud for ativado, aqui vira leitura de `public.profiles`
 * com RLS `has_role(auth.uid(), 'admin')`.
 */
import { createFileRoute } from "@tanstack/react-router";
import { denyIfNotAdmin, jsonResponse } from "@/lib/admin-auth.server";

export const Route = createFileRoute("/api/admin/users")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const deny = denyIfNotAdmin(request);
        if (deny) return deny;
        return jsonResponse(200, {
          note: "Persistência local (mock). Ative o Cloud para ler de public.profiles.",
          users: [],
        });
      },
      PATCH: async ({ request }) => {
        const deny = denyIfNotAdmin(request);
        if (deny) return deny;
        return jsonResponse(501, {
          error: "not_implemented",
          reason: "Alteração de role vive no client até Cloud ativar.",
        });
      },
    },
  },
});

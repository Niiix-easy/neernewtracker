/**
 * `/api/admin/audit` — server-side.
 * Sem Cloud, o log real vive no localStorage do admin (ver
 * `/admin/auditoria`). Este endpoint documenta o contrato e valida
 * autorização admin — ao ativar Cloud vira leitura paginada de
 * `public.audit_log` com RLS `has_role(auth.uid(), 'admin')`.
 */
import { createFileRoute } from "@tanstack/react-router";
import { denyIfNotAdmin, jsonResponse } from "@/lib/admin-auth.server";

export const Route = createFileRoute("/api/admin/audit")({
  server: {
    handlers: {
      GET: async ({ request }) => {
        const deny = denyIfNotAdmin(request);
        if (deny) return deny;
        const url = new URL(request.url);
        const page = Math.max(1, Number(url.searchParams.get("page") ?? "1") || 1);
        const pageSize = Math.min(
          200,
          Math.max(1, Number(url.searchParams.get("pageSize") ?? "50") || 50),
        );
        return jsonResponse(200, {
          note: "Persistência local (mock). Ative o Cloud para ler de public.audit_log.",
          page,
          pageSize,
          total: 0,
          entries: [],
        });
      },
    },
  },
});

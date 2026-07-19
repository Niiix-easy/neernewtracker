/**
 * Server functions para o painel de storage de webhooks.
 * Retorna snapshot de idempotência + rate-limit filtrado por período/provider.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth.server";

const SnapshotSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  provider: z.string().optional(),
  adminToken: z.string().optional(),
});

export const fetchWebhookStorageSnapshot = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SnapshotSchema.parse(input))
  .handler(async ({ data }) => {
    // Guard admin via HMAC token (mesmo esquema das rotas /api/admin/*)
    const headers = new Headers();
    if (data.adminToken) headers.set("authorization", `Bearer ${data.adminToken}`);
    const guard = requireAdmin(new Request("http://x", { headers }));
    if (!guard.ok) {
      return { error: guard.error, status: guard.status } as const;
    }
    const { getWebhookStorageSnapshot } = await import(
      "@/lib/webhook-persistence.server"
    );
    const snap = await getWebhookStorageSnapshot({
      from: data.from,
      to: data.to,
      provider: data.provider,
    });
    return { ok: true as const, snapshot: snap };
  });

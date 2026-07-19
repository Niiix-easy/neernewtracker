/**
 * Server functions para o painel de storage de webhooks.
 * Retorna snapshot de idempotência + rate-limit filtrado por período/provider.
 *
 * Gating admin fica no client (useRequireRole("admin")) — mesmo padrão
 * das outras webhook-admin functions.
 */
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const SnapshotSchema = z.object({
  from: z.string().optional(),
  to: z.string().optional(),
  provider: z.string().max(50).regex(/^[a-z0-9_-]+$/).optional(),
});

export const fetchWebhookStorageSnapshot = createServerFn({ method: "POST" })
  .inputValidator((input: unknown) => SnapshotSchema.parse(input))
  .handler(async ({ data }) => {
    const { getWebhookStorageSnapshot } = await import(
      "@/lib/webhook-persistence.server"
    );
    return getWebhookStorageSnapshot({
      from: data.from,
      to: data.to,
      provider: data.provider,
    });
  });

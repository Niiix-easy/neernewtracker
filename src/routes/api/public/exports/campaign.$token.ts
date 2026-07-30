/**
 * MÓDULO INDEPENDENTE — download assinado do export assíncrono de campanhas.
 *
 * O token HMAC (jobId + uid + exp) é a autorização: sem sessão, mas com
 * expiração curta e vinculado ao admin que o gerou. O conteúdo só é servido
 * quando o job está `ready`, pertence ao uid do token e não expirou.
 */
import { createFileRoute } from "@tanstack/react-router";
import { verifyCampaignExportToken } from "@/lib/campaign-export-token";

export const Route = createFileRoute("/api/public/exports/campaign/$token")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const secret = process.env.EXPORT_SIGNING_SECRET;
        if (!secret) return new Response("export signing not configured", { status: 500 });

        const verified = await verifyCampaignExportToken(params.token, secret);
        if (!verified.ok) {
          const status = verified.reason === "expired" ? 410 : 401;
          return new Response(`invalid token: ${verified.reason}`, { status });
        }

        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { data: job } = await supabaseAdmin
          .from("campaign_export_jobs")
          .select("id,user_id,format,status,content,sha256,expires_at")
          .eq("id", verified.payload.jobId)
          .maybeSingle();

        if (!job || job.user_id !== verified.payload.uid) {
          return new Response("not found", { status: 404 });
        }
        if (job.status !== "ready" || !job.content) {
          return new Response("job not ready", { status: 409 });
        }
        if (Date.parse(job.expires_at) <= Date.now()) {
          await supabaseAdmin
            .from("campaign_export_jobs")
            .update({ status: "expired", content: null })
            .eq("id", job.id);
          return new Response("expired", { status: 410 });
        }

        const isJson = job.format === "json";
        const filename = `campanhas-${job.id.slice(0, 8)}.${isJson ? "json" : "csv"}`;
        return new Response(job.content, {
          headers: {
            "content-type": isJson ? "application/json; charset=utf-8" : "text/csv; charset=utf-8",
            "content-disposition": `attachment; filename="${filename}"`,
            etag: job.sha256 ? `"${job.sha256}"` : "",
            "cache-control": "no-store",
          },
        });
      },
    },
  },
});

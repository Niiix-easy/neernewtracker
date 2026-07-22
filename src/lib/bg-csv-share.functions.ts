// Server functions para compartilhamento seguro (Storage signed URL) e notificação
// por e-mail de exports CSV em background gerados client-side.
//
// Segurança:
//  - requireSupabaseAuth garante usuário autenticado; role admin é revalidada
//    no handler (nunca via supabaseAdmin) antes de operações privilegiadas.
//  - O arquivo é gravado em "lgpd-exports/bg-csv/{userId}/{jobId}.csv".
//  - Signed URL com TTL curto (padrão 24h; máx 7 dias).
//  - Recipient do e-mail é forçado ao próprio e-mail do usuário autenticado
//    (nunca aceita destinatário arbitrário vindo do browser).

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const BUCKET = "lgpd-exports";
const MAX_TTL_SECONDS = 60 * 60 * 24 * 7; // 7 dias
const DEFAULT_TTL_SECONDS = 60 * 60 * 24; // 24h

const shareSchema = z.object({
  jobId: z.string().min(1).max(200),
  filename: z.string().min(1).max(200),
  csvBase64: z.string().min(1).max(50 * 1024 * 1024), // ~50MB base64 (~37MB CSV)
  ttlSeconds: z.number().int().positive().max(MAX_TTL_SECONDS).optional(),
  notifyEmail: z.boolean().optional(),
  rows: z.number().int().nonnegative().optional(),
  sizeBytes: z.number().int().nonnegative().optional(),
});

export type ShareBgCsvInput = z.infer<typeof shareSchema>;

export type ShareBgCsvResult = {
  signedUrl: string;
  expiresAt: string; // ISO
  emailed: boolean;
  emailReason?: string | null;
  recipient?: string | null;
};

function b64ToBytes(b64: string): Uint8Array {
  // atob está disponível no runtime Workers/Node
  const bin = atob(b64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function sanitizeSegment(s: string): string {
  return s.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 120);
}

export const shareBgCsv = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((raw: unknown) => shareSchema.parse(raw))
  .handler(async ({ data, context }): Promise<ShareBgCsvResult> => {
    const { supabase, userId, claims } = context;

    // Reautorização: exige role admin via has_role (RLS aplicada, callable pelo próprio usuário)
    const { data: isAdmin, error: roleErr } = await supabase.rpc("has_role", {
      _user_id: userId,
      _role: "admin",
    });
    if (roleErr) throw new Error(`Falha ao validar permissão: ${roleErr.message}`);
    if (!isAdmin) throw new Error("Forbidden: apenas administradores podem compartilhar exports.");

    const ttl = data.ttlSeconds ?? DEFAULT_TTL_SECONDS;
    const jobIdSafe = sanitizeSegment(data.jobId);
    const fileSafe = sanitizeSegment(data.filename);
    const objectPath = `bg-csv/${userId}/${jobIdSafe}-${fileSafe}`;

    // Upload via cliente admin (RLS-bypass) — já autorizamos acima.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const bytes = b64ToBytes(data.csvBase64);
    const { error: upErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .upload(objectPath, bytes, {
        contentType: "text/csv; charset=utf-8",
        upsert: true,
        cacheControl: "no-store",
      });
    if (upErr) throw new Error(`Falha ao enviar CSV: ${upErr.message}`);

    const { data: signed, error: signErr } = await supabaseAdmin.storage
      .from(BUCKET)
      .createSignedUrl(objectPath, ttl, { download: fileSafe });
    if (signErr || !signed?.signedUrl) {
      throw new Error(`Falha ao gerar link assinado: ${signErr?.message ?? "sem URL"}`);
    }

    const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

    // Notificação por e-mail (opt-in). Destinatário = e-mail do próprio admin autenticado.
    let emailed = false;
    let emailReason: string | null = null;
    if (data.notifyEmail) {
      const recipient = (claims as { email?: string } | null | undefined)?.email ?? null;
      if (!recipient) {
        emailReason = "E-mail do usuário autenticado indisponível nas claims.";
      } else {
        try {
          const { sendLovableEmail } = await import("@lovable.dev/email-js");
          const apiKey = process.env.LOVABLE_API_KEY;
          if (!apiKey) throw new Error("LOVABLE_API_KEY não configurada.");
          const rows = data.rows ?? 0;
          const bytesKb = Math.round((data.sizeBytes ?? bytes.byteLength) / 1024);
          const expLocal = new Date(expiresAt).toLocaleString("pt-BR");
          const subject = `NerTracker: seu export CSV está pronto (${rows.toLocaleString("pt-BR")} linhas)`;
          const html = `
            <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111">
              <h2 style="margin:0 0 12px">Export CSV concluído</h2>
              <p>Olá,</p>
              <p>Sua exportação em background da auditoria foi finalizada com sucesso.</p>
              <ul style="line-height:1.7">
                <li><strong>Arquivo:</strong> ${fileSafe}</li>
                <li><strong>Linhas:</strong> ${rows.toLocaleString("pt-BR")}</li>
                <li><strong>Tamanho:</strong> ${bytesKb.toLocaleString("pt-BR")} KB</li>
                <li><strong>Job ID:</strong> ${jobIdSafe}</li>
                <li><strong>Link válido até:</strong> ${expLocal}</li>
              </ul>
              <p style="margin:24px 0">
                <a href="${signed.signedUrl}"
                   style="background:#111;color:#fff;padding:12px 20px;border-radius:6px;text-decoration:none;display:inline-block">
                  Baixar CSV
                </a>
              </p>
              <p style="font-size:12px;color:#555">
                Se o botão não funcionar, copie e cole este link no navegador:<br>
                <span style="word-break:break-all">${signed.signedUrl}</span>
              </p>
              <hr style="border:none;border-top:1px solid #eee;margin:24px 0" />
              <p style="font-size:12px;color:#777">
                Este link expira automaticamente. Não encaminhe para terceiros.
              </p>
            </div>
          `;
          const text = `Seu export CSV está pronto.\nArquivo: ${fileSafe}\nLinhas: ${rows}\nJob: ${jobIdSafe}\nLink (válido até ${expLocal}): ${signed.signedUrl}\n`;
          const senderDomain = process.env.SENDER_DOMAIN || process.env.FROM_DOMAIN || "";
          const fromAddr = senderDomain
            ? `NerTracker <notify@${senderDomain}>`
            : "NerTracker <notify@lovable.app>";
          await sendLovableEmail(
            {
              to: recipient,
              from: fromAddr,
              sender_domain: senderDomain || undefined,
              subject,
              html,
              text,
              idempotency_key: `bg-csv-${jobIdSafe}`,
            },
            { apiKey },
          );
          emailed = true;
        } catch (e) {
          emailReason = (e as Error).message;
        }
      }
    }

    return { signedUrl: signed.signedUrl, expiresAt, emailed, emailReason, recipient: data.notifyEmail ? ((claims as { email?: string } | null | undefined)?.email ?? null) : null };
  });

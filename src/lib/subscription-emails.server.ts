/**
 * Server-only helper to send subscription-related emails via Lovable's
 * managed email API.
 */

type SendOptions = {
  to: string;
  subject: string;
  html: string;
};

export async function sendSubscriptionEmail(opts: SendOptions): Promise<void> {
  const apiKey = process.env.LOVABLE_API_KEY;
  if (!apiKey) {
    console.warn("[subscription-emails] LOVABLE_API_KEY not set; skipping send");
    return;
  }
  try {
    const res = await fetch("https://ai.gateway.lovable.dev/v1/emails/send", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        to: opts.to,
        subject: opts.subject,
        html: opts.html,
      }),
    });
    if (!res.ok) {
      const body = await res.text();
      console.error(`[subscription-emails] send failed [${res.status}]: ${body}`);
    }
  } catch (e) {
    console.error("[subscription-emails] send error:", e);
  }
}

export function renderPlanChangedEmail(planName: string, status: string): { subject: string; html: string } {
  return {
    subject: `Sua assinatura NerTracker foi atualizada — ${planName}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827">
        <h2 style="margin-top:0">Plano atualizado ✅</h2>
        <p>Seu plano na <strong>NerTracker</strong> agora é <strong>${escapeHtml(planName)}</strong>.</p>
        <p>Status atual: <strong>${escapeHtml(status)}</strong>.</p>
        <p style="color:#6b7280;font-size:12px">Você pode gerenciar sua assinatura em qualquer momento pelo painel.</p>
      </div>
    `,
  };
}

export function renderPaymentFailedEmail(planName: string, reason: string | null): { subject: string; html: string } {
  return {
    subject: "Falha no pagamento da sua assinatura NerTracker",
    html: `
      <div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;color:#111827">
        <h2 style="margin-top:0;color:#b91c1c">Pagamento não concluído ⚠️</h2>
        <p>Não conseguimos processar o pagamento da sua assinatura <strong>${escapeHtml(planName)}</strong>.</p>
        ${reason ? `<p><strong>Motivo:</strong> ${escapeHtml(reason)}</p>` : ""}
        <p>Atualize seu método de pagamento no painel para manter o acesso.</p>
      </div>
    `,
  };
}

function escapeHtml(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

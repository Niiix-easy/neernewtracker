/**
 * Server functions do módulo Afiliado.
 *
 * - `validateInviteCode`: pública, usada na tela de cadastro (convite obrigatório).
 * - `getMyReferral`: código do afiliado + progresso do ciclo de 30 dias.
 * - `attachReferral`: vincula o usuário recém-criado ao afiliado do convite.
 * - `claimReferralReward`: concede 30 dias de assinatura quando a meta de 10
 *   indicações em 30 dias foi batida e ainda não foi resgatada.
 */
import { createServerFn } from "@tanstack/react-start";
import {
  buildReferralCorrelationId,
  buildReferralRewardMessage,
  NOTIFICATION_MAX_ATTEMPTS,
} from "@/lib/notification-queue";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildReferralCode,
  computeReferralProgress,
  countedSignups,
  normalizeInviteToken,
  normalizeReferralCode,
  INVITE_TTL_MS,
  REFERRED_ACCESS_MS,
  REFERRAL_GOAL,
  REFERRAL_CYCLE_DAYS,
  type ReferralSignupRow,
} from "@/lib/referrals";

function newInviteToken(): string {
  const rnd = globalThis.crypto?.randomUUID?.() ?? Math.random().toString(36).slice(2);
  return `inv${Date.now().toString(36)}${rnd.replace(/-/g, "").slice(0, 16)}`;
}




export const validateInviteCode = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) =>
    z.object({ code: z.string().min(1).max(32), token: z.string().max(64).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data }) => {
    const code = normalizeReferralCode(data.code);
    if (!code) return { valid: false as const, reason: "codigo_invalido" as const };
    const token = normalizeInviteToken(data.token);
    if (!token) return { valid: false as const, reason: "convite_inexistente" as const };

    // A RPC é SECURITY DEFINER e não é mais executável por visitantes anônimos:
    // a validação do convite acontece somente aqui, no servidor.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: rows, error } = await supabaseAdmin.rpc("referral_invite_status", { _token: token });
    if (error) return { valid: false as const, reason: "convite_inexistente" as const };
    const row = Array.isArray(rows) ? rows[0] : rows;
    if (!row) return { valid: false as const, reason: "convite_inexistente" as const };
    if (String(row.code).toUpperCase() !== code) {
      return { valid: false as const, reason: "convite_inexistente" as const };
    }
    if (!row.valid) {
      return { valid: false as const, reason: (row.reason ?? "convite_expirado") as string, expiresAt: row.expires_at };
    }
    return { valid: true as const, expiresAt: row.expires_at as string };
  });

/** Gera um link de convite válido por 1 hora. */
export const createInvite = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: existing } = await supabaseAdmin
      .from("referral_codes").select("code").eq("user_id", context.userId).maybeSingle();
    const code = existing?.code ?? buildReferralCode(context.userId);
    if (!existing?.code) {
      await supabaseAdmin.from("referral_codes").insert({ user_id: context.userId, code });
    }

    const token = newInviteToken();
    const issuedAt = new Date();
    const expiresAt = new Date(issuedAt.getTime() + INVITE_TTL_MS);
    const { error } = await supabaseAdmin.from("referral_invites").insert({
      token,
      referrer_user_id: context.userId,
      code,
      issued_at: issuedAt.toISOString(),
      expires_at: expiresAt.toISOString(),
    });
    if (error) throw new Error(error.message);
    return { token, code, issuedAt: issuedAt.toISOString(), expiresAt: expiresAt.toISOString() };
  });

export const getMyReferral = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;

    let code = buildReferralCode(userId);
    const { data: existing } = await supabase
      .from("referral_codes").select("code").eq("user_id", userId).maybeSingle();
    if (existing?.code) code = existing.code;
    else await supabase.from("referral_codes").insert({ user_id: userId, code });

    const { data: signups } = await supabase
      .from("referral_signups")
      .select("id, created_at, referred_user_id, counted, reason, validated_at, invite_token")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: true });

    const { data: rewards } = await supabase
      .from("referral_rewards")
      .select("id, granted_at, months, referrals_count")
      .eq("user_id", userId)
      .order("granted_at", { ascending: false });

    // referral_invites é server-only (sem acesso via Data API); leitura escopada ao dono.
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const { data: invites } = await supabaseAdmin
      .from("referral_invites")
      .select("token, issued_at, expires_at, used_at")
      .eq("referrer_user_id", userId)
      .order("issued_at", { ascending: false })
      .limit(20);

    const rows = (signups ?? []) as ReferralSignupRow[];
    const progress = computeReferralProgress(countedSignups(rows));
    const claimed = rewards?.length ?? 0;

    return {
      code,
      goal: REFERRAL_GOAL,
      cycleDays: REFERRAL_CYCLE_DAYS,
      inviteTtlMs: INVITE_TTL_MS,
      referredAccessMs: REFERRED_ACCESS_MS,
      progress,
      signups: rows,
      invites: invites ?? [],
      rewards: rewards ?? [],
      claimable: Math.max(0, progress.earnedRewards - claimed),
    };
  });

export const attachReferral = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) =>
    z.object({ code: z.string().min(1).max(32), token: z.string().max(64).optional() }).parse(data ?? {}),
  )
  .handler(async ({ data, context }) => {
    const code = normalizeReferralCode(data.code);
    if (!code) return { attached: false as const, reason: "codigo_invalido" };
    const token = normalizeInviteToken(data.token);
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: owner } = await supabaseAdmin
      .from("referral_codes").select("user_id").ilike("code", code).maybeSingle();
    if (!owner?.user_id) return { attached: false as const, reason: "convite_inexistente" };
    if (owner.user_id === context.userId) return { attached: false as const, reason: "auto_indicacao" };

    const { data: already } = await supabaseAdmin
      .from("referral_signups").select("id").eq("referred_user_id", context.userId).maybeSingle();
    if (already?.id) return { attached: false as const, reason: "ja_vinculado" };

    // Convite obrigatório e válido por 1 hora — expirado/reutilizado não conta na cota.
    let counted = true;
    let reason: string | null = null;
    if (!token) {
      counted = false;
      reason = "convite_inexistente";
    } else {
      const { data: invite } = await supabaseAdmin
        .from("referral_invites")
        .select("token, code, expires_at, used_at, referrer_user_id")
        .eq("token", token)
        .maybeSingle();
      if (!invite || invite.referrer_user_id !== owner.user_id) {
        counted = false;
        reason = "convite_inexistente";
      } else if (invite.used_at) {
        counted = false;
        reason = "convite_ja_utilizado";
      } else if (new Date(invite.expires_at).getTime() <= Date.now()) {
        counted = false;
        reason = "convite_expirado";
      } else {
        await supabaseAdmin
          .from("referral_invites")
          .update({ used_at: new Date().toISOString(), used_by: context.userId })
          .eq("token", token);
      }
    }

    const { error } = await supabaseAdmin.from("referral_signups").insert({
      referrer_user_id: owner.user_id,
      referred_user_id: context.userId,
      code,
      counted,
      reason,
      invite_token: token,
      validated_at: new Date().toISOString(),
    });
    if (error) return { attached: false as const, reason: error.message };

    // Acesso do indicado: 15 minutos, somente leitura (sem integrações).
    const accessEnd = new Date(Date.now() + REFERRED_ACCESS_MS).toISOString();
    const { data: sub } = await supabaseAdmin
      .from("user_subscriptions")
      .select("id")
      .eq("user_id", context.userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (sub?.id) {
      await supabaseAdmin
        .from("user_subscriptions")
        .update({ status: "trialing", current_period_end: accessEnd })
        .eq("id", sub.id);
    } else {
      await supabaseAdmin.from("user_subscriptions").insert({
        user_id: context.userId,
        provider: "referral",
        status: "trialing",
        plan_slug: "pro",
        current_period_start: new Date().toISOString(),
        current_period_end: accessEnd,
        metadata: { source: "referral_invite", invite_token: token, code },
      });
    }

    return { attached: true as const, counted, reason, accessEndsAt: accessEnd };
  });

export const claimReferralReward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;

    const { data: signups } = await supabase
      .from("referral_signups")
      .select("id, created_at, referred_user_id, counted")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: true });

    const progress = computeReferralProgress(countedSignups((signups ?? []) as ReferralSignupRow[]));
    const { count } = await supabase
      .from("referral_rewards")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId);

    const claimed = count ?? 0;
    if (progress.earnedRewards <= claimed) {
      return { granted: false as const, reason: "sem_recompensa_disponivel", claimable: 0 };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
    const cycle = progress.cycles.filter((c) => c.status === "rewarded")[claimed];
    const { data: cycleRow } = await supabaseAdmin
      .from("referral_cycles")
      .insert({
        user_id: userId,
        started_at: new Date(cycle.startedAt).toISOString(),
        ends_at: new Date(cycle.endsAt).toISOString(),
        goal: REFERRAL_GOAL,
        achieved_count: cycle.count,
        status: "rewarded",
        rewarded_at: new Date(cycle.rewardedAt ?? cycle.endsAt).toISOString(),
      })
      .select("id")
      .maybeSingle();

    await supabaseAdmin.from("referral_rewards").insert({
      user_id: userId,
      cycle_id: cycleRow?.id ?? null,
      months: 1,
      referrals_count: cycle.count,
      notes: "Meta de 10 indicações em 30 dias",
    });

    // Estende (ou cria) a assinatura por 30 dias.
    const { data: sub } = await supabaseAdmin
      .from("user_subscriptions")
      .select("id, current_period_end, status")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    const base = sub?.current_period_end ? new Date(sub.current_period_end).getTime() : Date.now();
    const end = new Date(Math.max(base, Date.now()) + 30 * 24 * 60 * 60 * 1000).toISOString();

    if (sub?.id) {
      await supabaseAdmin
        .from("user_subscriptions")
        .update({ status: "active", current_period_end: end })
        .eq("id", sub.id);
    } else {
      await supabaseAdmin.from("user_subscriptions").insert({
        user_id: userId,
        provider: "referral",
        status: "active",
        plan_slug: "pro",
        current_period_start: new Date().toISOString(),
        current_period_end: end,
      });
    }

    // Notificação INTERNA (sem e-mail): enfileirada com retries/backoff.
    const rewardedAtIso = new Date(cycle.rewardedAt ?? cycle.endsAt).toISOString();
    const correlationId = buildReferralCorrelationId(userId, rewardedAtIso);
    const message = buildReferralRewardMessage({
      referrals: cycle.count,
      goal: REFERRAL_GOAL,
      cycleStartedAt: new Date(cycle.startedAt).toISOString(),
      cycleEndsAt: new Date(cycle.endsAt).toISOString(),
      rewardedAt: rewardedAtIso,
      subscriptionEndsAt: end,
      correlationId,
    });
    await supabaseAdmin
      .from("app_notification_queue")
      .upsert(
        {
          user_id: userId,
          kind: message.kind,
          sender: message.sender,
          subject: message.subject,
          body: message.body,
          correlation_id: message.correlationId,
          payload: message.payload as never,
          status: "pending",
          attempts: 0,
          max_attempts: NOTIFICATION_MAX_ATTEMPTS,
          next_attempt_at: new Date().toISOString(),
        },
        { onConflict: "user_id,kind,correlation_id", ignoreDuplicates: true },
      );

    return {
      granted: true as const,
      periodEnd: end,
      correlationId,
      notification: { sender: message.sender, subject: message.subject },
      claimable: progress.earnedRewards - claimed - 1,
    };
  });

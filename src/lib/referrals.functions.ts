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
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import {
  buildReferralCode,
  computeReferralProgress,
  normalizeReferralCode,
  REFERRAL_GOAL,
  REFERRAL_CYCLE_DAYS,
  type ReferralSignup,
} from "@/lib/referrals";

export const validateInviteCode = createServerFn({ method: "POST" })
  .inputValidator((data: unknown) => z.object({ code: z.string().min(1).max(32) }).parse(data ?? {}))
  .handler(async ({ data }) => {
    const code = normalizeReferralCode(data.code);
    if (!code) return { valid: false as const };
    const { createClient } = await import("@supabase/supabase-js");
    const key = process.env.SUPABASE_PUBLISHABLE_KEY!;
    const client = createClient(process.env.SUPABASE_URL!, key, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input: RequestInfo | URL, init?: RequestInit) => {
          const h = new Headers(init?.headers);
          if (key.startsWith("sb_") && h.get("Authorization") === `Bearer ${key}`) h.delete("Authorization");
          h.set("apikey", key);
          return fetch(input, { ...init, headers: h });
        },
      },
    });
    const { data: ok, error } = await client.rpc("referral_code_exists", { _code: code });
    if (error) return { valid: false as const };
    return { valid: Boolean(ok) };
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
      .select("id, created_at, referred_user_id")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: true });

    const { data: rewards } = await supabase
      .from("referral_rewards")
      .select("id, granted_at, months, referrals_count")
      .eq("user_id", userId)
      .order("granted_at", { ascending: false });

    const progress = computeReferralProgress((signups ?? []) as ReferralSignup[]);
    const claimed = rewards?.length ?? 0;

    return {
      code,
      goal: REFERRAL_GOAL,
      cycleDays: REFERRAL_CYCLE_DAYS,
      progress,
      rewards: rewards ?? [],
      claimable: Math.max(0, progress.earnedRewards - claimed),
    };
  });

export const attachReferral = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((data: unknown) => z.object({ code: z.string().min(1).max(32) }).parse(data ?? {}))
  .handler(async ({ data, context }) => {
    const code = normalizeReferralCode(data.code);
    if (!code) return { attached: false as const, reason: "codigo_invalido" };
    const { supabaseAdmin } = await import("@/integrations/supabase/client.server");

    const { data: owner } = await supabaseAdmin
      .from("referral_codes").select("user_id").ilike("code", code).maybeSingle();
    if (!owner?.user_id) return { attached: false as const, reason: "convite_inexistente" };
    if (owner.user_id === context.userId) return { attached: false as const, reason: "auto_indicacao" };

    const { data: already } = await supabaseAdmin
      .from("referral_signups").select("id").eq("referred_user_id", context.userId).maybeSingle();
    if (already?.id) return { attached: false as const, reason: "ja_vinculado" };

    const { error } = await supabaseAdmin.from("referral_signups").insert({
      referrer_user_id: owner.user_id,
      referred_user_id: context.userId,
      code,
    });
    if (error) return { attached: false as const, reason: error.message };
    return { attached: true as const };
  });

export const claimReferralReward = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .handler(async ({ context }) => {
    const { supabase, userId } = context;

    const { data: signups } = await supabase
      .from("referral_signups")
      .select("id, created_at, referred_user_id")
      .eq("referrer_user_id", userId)
      .order("created_at", { ascending: true });

    const progress = computeReferralProgress((signups ?? []) as ReferralSignup[]);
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

    return {
      granted: true as const,
      periodEnd: end,
      claimable: progress.earnedRewards - claimed - 1,
    };
  });

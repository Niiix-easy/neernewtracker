-- ============ Afiliados ============
CREATE TABLE public.referral_codes (
  user_id UUID PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.referral_codes TO authenticated;
GRANT ALL ON public.referral_codes TO service_role;
ALTER TABLE public.referral_codes ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own referral code select" ON public.referral_codes FOR SELECT TO authenticated USING (auth.uid() = user_id);
CREATE POLICY "own referral code insert" ON public.referral_codes FOR INSERT TO authenticated WITH CHECK (auth.uid() = user_id);

CREATE TABLE public.referral_signups (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  referrer_user_id UUID NOT NULL,
  referred_user_id UUID NOT NULL UNIQUE,
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX referral_signups_referrer_idx ON public.referral_signups (referrer_user_id, created_at DESC);
GRANT SELECT ON public.referral_signups TO authenticated;
GRANT ALL ON public.referral_signups TO service_role;
ALTER TABLE public.referral_signups ENABLE ROW LEVEL SECURITY;
CREATE POLICY "referrer reads own signups" ON public.referral_signups FOR SELECT TO authenticated
  USING (auth.uid() = referrer_user_id OR auth.uid() = referred_user_id);

CREATE TABLE public.referral_cycles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  started_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ends_at TIMESTAMPTZ NOT NULL,
  goal INTEGER NOT NULL DEFAULT 10,
  achieved_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active',
  rewarded_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX referral_cycles_user_idx ON public.referral_cycles (user_id, started_at DESC);
GRANT SELECT ON public.referral_cycles TO authenticated;
GRANT ALL ON public.referral_cycles TO service_role;
ALTER TABLE public.referral_cycles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own cycles" ON public.referral_cycles FOR SELECT TO authenticated USING (auth.uid() = user_id);

CREATE TABLE public.referral_rewards (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL,
  cycle_id UUID REFERENCES public.referral_cycles(id) ON DELETE SET NULL,
  months INTEGER NOT NULL DEFAULT 1,
  referrals_count INTEGER NOT NULL DEFAULT 10,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notes TEXT
);
CREATE INDEX referral_rewards_user_idx ON public.referral_rewards (user_id, granted_at DESC);
GRANT SELECT ON public.referral_rewards TO authenticated;
GRANT ALL ON public.referral_rewards TO service_role;
ALTER TABLE public.referral_rewards ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own rewards" ON public.referral_rewards FOR SELECT TO authenticated USING (auth.uid() = user_id);

-- Validação pública do código de convite (sem expor a tabela)
CREATE OR REPLACE FUNCTION public.referral_code_exists(_code TEXT)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM public.referral_codes WHERE lower(code) = lower(_code));
$$;
GRANT EXECUTE ON FUNCTION public.referral_code_exists(TEXT) TO anon, authenticated;

-- ============ Links de download de relatório (uso único / rotativo) ============
CREATE TABLE public.report_download_links (
  token TEXT PRIMARY KEY,
  user_id UUID NOT NULL,
  correlation_id TEXT NOT NULL,
  attempt_index INTEGER,
  issued_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  rotated_from TEXT,
  max_uses INTEGER NOT NULL DEFAULT 1,
  uses INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX report_download_links_user_idx ON public.report_download_links (user_id, issued_at DESC);
GRANT SELECT ON public.report_download_links TO authenticated;
GRANT ALL ON public.report_download_links TO service_role;
ALTER TABLE public.report_download_links ENABLE ROW LEVEL SECURITY;
CREATE POLICY "own report links" ON public.report_download_links FOR SELECT TO authenticated USING (auth.uid() = user_id);
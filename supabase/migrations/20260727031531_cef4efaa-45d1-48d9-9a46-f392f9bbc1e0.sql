CREATE TABLE IF NOT EXISTS public.referral_invites (
  token text PRIMARY KEY,
  referrer_user_id uuid NOT NULL,
  code text NOT NULL,
  issued_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  used_by uuid
);

GRANT SELECT ON public.referral_invites TO authenticated;
GRANT ALL ON public.referral_invites TO service_role;
ALTER TABLE public.referral_invites ENABLE ROW LEVEL SECURITY;

CREATE POLICY "own invites read" ON public.referral_invites
  FOR SELECT TO authenticated
  USING (auth.uid() = referrer_user_id);

CREATE INDEX IF NOT EXISTS referral_invites_referrer_idx
  ON public.referral_invites (referrer_user_id, issued_at DESC);

ALTER TABLE public.referral_signups
  ADD COLUMN IF NOT EXISTS counted boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS reason text,
  ADD COLUMN IF NOT EXISTS validated_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS invite_token text;

CREATE OR REPLACE FUNCTION public.referral_invite_status(_token text)
RETURNS TABLE(valid boolean, code text, expires_at timestamptz, reason text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT
    (i.used_at IS NULL AND i.expires_at > now()) AS valid,
    i.code,
    i.expires_at,
    CASE
      WHEN i.used_at IS NOT NULL THEN 'convite_ja_utilizado'
      WHEN i.expires_at <= now() THEN 'convite_expirado'
      ELSE NULL
    END AS reason
  FROM public.referral_invites i
  WHERE i.token = _token;
$$;

REVOKE ALL ON FUNCTION public.referral_invite_status(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.referral_invite_status(text) TO anon, authenticated, service_role;
-- 1) SECURITY DEFINER functions must not be callable by anonymous visitors
REVOKE EXECUTE ON FUNCTION public.referral_invite_status(text) FROM anon, public;
REVOKE EXECUTE ON FUNCTION public.referral_code_exists(text) FROM anon, public;
GRANT EXECUTE ON FUNCTION public.referral_invite_status(text) TO service_role;
GRANT EXECUTE ON FUNCTION public.referral_code_exists(text) TO service_role;

-- 2) referral_invites: server-only (tokens never reachable through the Data API)
DROP POLICY IF EXISTS "own invites read" ON public.referral_invites;
REVOKE ALL ON public.referral_invites FROM anon, authenticated;
GRANT ALL ON public.referral_invites TO service_role;
ALTER TABLE public.referral_invites ENABLE ROW LEVEL SECURITY;
CREATE POLICY "referral_invites service role only"
  ON public.referral_invites FOR ALL TO service_role USING (true) WITH CHECK (true);

-- 3) pixel_events: keep admin-only SELECT, but grant the privilege so the
--    admin realtime dashboard works; anon stays fully revoked.
REVOKE ALL ON public.pixel_events FROM anon;
GRANT SELECT ON public.pixel_events TO authenticated;
GRANT ALL ON public.pixel_events TO service_role;
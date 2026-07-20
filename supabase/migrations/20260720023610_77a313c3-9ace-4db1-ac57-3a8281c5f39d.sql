-- Convert SECURITY DEFINER helpers to SECURITY INVOKER
-- Callers only ever pass their own auth.uid(), and RLS on user_roles /
-- user_subscriptions already limits self-reads, so INVOKER is safe and
-- removes the escalated-privilege surface the linter flagged.
CREATE OR REPLACE FUNCTION public.has_role(_user_id uuid, _role public.app_role)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_roles WHERE user_id = _user_id AND role = _role
  )
$$;

CREATE OR REPLACE FUNCTION public.has_active_subscription(_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.user_subscriptions
    WHERE user_id = _user_id
      AND status IN ('active','trialing','past_due')
      AND (current_period_end IS NULL OR current_period_end > now())
  );
$$;

-- Also lock down EXECUTE surface: only authenticated (needed for RLS +
-- app RPC calls with own uid) and service_role. No anon, no PUBLIC.
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_active_subscription(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.has_active_subscription(uuid) TO authenticated, service_role;

-- Admin-only write policies on user_roles: prevent privilege escalation
-- by blocking any authenticated user from assigning/altering roles.
-- service_role bypasses RLS and remains the write path for server code.
CREATE POLICY "admins insert user_roles"
  ON public.user_roles FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins update user_roles"
  ON public.user_roles FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins delete user_roles"
  ON public.user_roles FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- Admin-only write policies on user_subscriptions: block user tampering
-- with billing state. Webhooks use service_role which bypasses RLS.
CREATE POLICY "admins insert user_subscriptions"
  ON public.user_subscriptions FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins update user_subscriptions"
  ON public.user_subscriptions FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins delete user_subscriptions"
  ON public.user_subscriptions FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));

-- Admin-only write policies on subscription_events for the same reason.
CREATE POLICY "admins insert subscription_events"
  ON public.subscription_events FOR INSERT TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins update subscription_events"
  ON public.subscription_events FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role))
  WITH CHECK (public.has_role(auth.uid(), 'admin'::public.app_role));

CREATE POLICY "admins delete subscription_events"
  ON public.subscription_events FOR DELETE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'::public.app_role));
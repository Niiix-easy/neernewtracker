
CREATE TABLE public.pix_payment_events (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  request_id UUID NOT NULL REFERENCES public.pix_payment_requests(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  event_type TEXT NOT NULL CHECK (event_type IN ('created','proof_submitted','canceled','approved','rejected','note')),
  actor_user_id UUID,
  message TEXT,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now()
);

CREATE INDEX pix_payment_events_request_id_idx ON public.pix_payment_events(request_id, created_at DESC);
CREATE INDEX pix_payment_events_user_id_idx ON public.pix_payment_events(user_id, created_at DESC);

GRANT SELECT ON public.pix_payment_events TO authenticated;
GRANT ALL ON public.pix_payment_events TO service_role;

ALTER TABLE public.pix_payment_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "owner reads own pix events"
  ON public.pix_payment_events
  FOR SELECT TO authenticated
  USING (auth.uid() = user_id);

CREATE POLICY "admins read all pix events"
  ON public.pix_payment_events
  FOR SELECT TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

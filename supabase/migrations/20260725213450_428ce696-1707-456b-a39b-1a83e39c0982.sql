
CREATE TABLE public.pix_payment_requests (
  id UUID NOT NULL DEFAULT gen_random_uuid() PRIMARY KEY,
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  plan_slug TEXT NOT NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency TEXT NOT NULL DEFAULT 'BRL',
  pix_key TEXT NOT NULL,
  txid TEXT,
  payer_name TEXT,
  comprovante_url TEXT,
  note TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','canceled')),
  decided_by UUID REFERENCES auth.users(id),
  decided_at TIMESTAMPTZ,
  decision_note TEXT,
  correlation_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX pix_payment_requests_user_idx ON public.pix_payment_requests(user_id, created_at DESC);
CREATE INDEX pix_payment_requests_status_idx ON public.pix_payment_requests(status, created_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.pix_payment_requests TO authenticated;
GRANT ALL ON public.pix_payment_requests TO service_role;

ALTER TABLE public.pix_payment_requests ENABLE ROW LEVEL SECURITY;

CREATE POLICY "user reads own pix requests"
  ON public.pix_payment_requests FOR SELECT TO authenticated
  USING (auth.uid() = user_id OR public.has_role(auth.uid(), 'admin'));

CREATE POLICY "user creates own pix requests"
  ON public.pix_payment_requests FOR INSERT TO authenticated
  WITH CHECK (auth.uid() = user_id AND status = 'pending');

CREATE POLICY "user cancels own pending pix"
  ON public.pix_payment_requests FOR UPDATE TO authenticated
  USING (auth.uid() = user_id AND status = 'pending')
  WITH CHECK (auth.uid() = user_id AND status IN ('pending','canceled'));

CREATE POLICY "admin manages pix requests"
  ON public.pix_payment_requests FOR UPDATE TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER pix_payment_requests_updated_at
  BEFORE UPDATE ON public.pix_payment_requests
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

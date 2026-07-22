
CREATE TABLE IF NOT EXISTS public.security_findings_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  scanner_name text NOT NULL,
  internal_id text NOT NULL,
  finding_name text,
  severity text NOT NULL DEFAULT 'warn',
  status text NOT NULL CHECK (status IN ('open','fixed','ignored')),
  rationale text,
  evidence_url text,
  commit_sha text,
  handled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  handled_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (scanner_name, internal_id, handled_at)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON public.security_findings_log TO authenticated;
GRANT ALL ON public.security_findings_log TO service_role;

ALTER TABLE public.security_findings_log ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Admins read security findings log"
  ON public.security_findings_log FOR SELECT
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins write security findings log"
  ON public.security_findings_log FOR INSERT
  TO authenticated
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE POLICY "Admins update security findings log"
  ON public.security_findings_log FOR UPDATE
  TO authenticated
  USING (public.has_role(auth.uid(), 'admin'))
  WITH CHECK (public.has_role(auth.uid(), 'admin'));

CREATE TRIGGER security_findings_log_updated_at
  BEFORE UPDATE ON public.security_findings_log
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Seed with the two findings just handled
INSERT INTO public.security_findings_log
  (scanner_name, internal_id, finding_name, severity, status, rationale, commit_sha)
VALUES
  ('supabase_lov', 'marketplace_orders_customer_pii_scope',
   'Customer PII in marketplace_orders correctly scoped',
   'warn', 'ignored',
   'RLS scopes customer_email/customer_name to auth.uid()=user_id OR admin. Não é vulnerabilidade — nota informacional.',
   current_setting('server_version_num', true)),
  ('supabase_lov', 'notification_delivery_attempts_no_service_role_policy',
   'notification_delivery_attempts sem policy service_role',
   'warn', 'ignored',
   'Backend escreve via supabaseAdmin (service role bypassa RLS por design). Policy service_role não é necessária.',
   current_setting('server_version_num', true));

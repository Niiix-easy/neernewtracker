ALTER TABLE public.export_audit_log DROP CONSTRAINT IF EXISTS export_audit_format_check;
ALTER TABLE public.export_audit_log ADD CONSTRAINT export_audit_format_check
  CHECK (format = ANY (ARRAY['csv','xlsx','json','pdf','zip','other']));
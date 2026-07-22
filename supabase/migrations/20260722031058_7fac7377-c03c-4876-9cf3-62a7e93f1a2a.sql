
ALTER TABLE public.admin_export_jobs DROP CONSTRAINT IF EXISTS admin_export_jobs_kind_check;
ALTER TABLE public.admin_export_jobs ADD CONSTRAINT admin_export_jobs_kind_check CHECK (kind = ANY (ARRAY['timeline'::text, 'audit'::text, 'suppressed'::text]));
ALTER TABLE public.admin_export_jobs DROP CONSTRAINT IF EXISTS admin_export_jobs_status_check;
ALTER TABLE public.admin_export_jobs ADD CONSTRAINT admin_export_jobs_status_check CHECK (status = ANY (ARRAY['queued'::text, 'running'::text, 'completed'::text, 'failed'::text, 'canceled'::text]));
ALTER TABLE public.admin_export_jobs ADD COLUMN IF NOT EXISTS cancel_requested boolean NOT NULL DEFAULT false;

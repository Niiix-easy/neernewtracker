ALTER TABLE public.trail_export_downloads
  ADD COLUMN IF NOT EXISTS content_sha256 text,
  ADD COLUMN IF NOT EXISTS etag text,
  ADD COLUMN IF NOT EXISTS rows_by_correlation jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS completed_correlation_ids text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS canceled_correlation_ids text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.export_checkpoints
  ADD COLUMN IF NOT EXISTS content_sha256 text,
  ADD COLUMN IF NOT EXISTS etag text,
  ADD COLUMN IF NOT EXISTS parts jsonb NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS rows_by_correlation jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS completed_correlation_ids text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS canceled_correlation_ids text[] NOT NULL DEFAULT '{}'::text[];

ALTER TABLE public.alert_delivery_attempts
  ADD COLUMN IF NOT EXISTS mode text NOT NULL DEFAULT 'initial',
  ADD COLUMN IF NOT EXISTS replay_of uuid,
  ADD COLUMN IF NOT EXISTS actor_user_id uuid;

CREATE INDEX IF NOT EXISTS idx_alert_delivery_attempts_corr
  ON public.alert_delivery_attempts (correlation_id, created_at ASC);
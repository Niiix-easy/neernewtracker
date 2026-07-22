
ALTER TABLE public.marketplace_sync_runs
  ADD COLUMN IF NOT EXISTS attempt integer NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 4,
  ADD COLUMN IF NOT EXISTS next_retry_at timestamptz,
  ADD COLUMN IF NOT EXISTS parent_run_id uuid REFERENCES public.marketplace_sync_runs(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_msr_parent ON public.marketplace_sync_runs(parent_run_id);
CREATE INDEX IF NOT EXISTS idx_msr_next_retry ON public.marketplace_sync_runs(next_retry_at) WHERE next_retry_at IS NOT NULL;

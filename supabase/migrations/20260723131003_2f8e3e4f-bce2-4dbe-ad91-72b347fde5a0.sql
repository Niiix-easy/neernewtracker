
CREATE EXTENSION IF NOT EXISTS pg_trgm;

ALTER TABLE public.api_catalog_test_runs
  ADD COLUMN IF NOT EXISTS notes TEXT,
  ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_api_catalog_runs_tags ON public.api_catalog_test_runs USING GIN (tags);
CREATE INDEX IF NOT EXISTS idx_api_catalog_runs_notes_trgm ON public.api_catalog_test_runs USING GIN (notes gin_trgm_ops);

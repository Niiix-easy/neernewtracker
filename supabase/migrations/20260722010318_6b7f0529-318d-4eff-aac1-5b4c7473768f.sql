ALTER TABLE public.e2e_test_runs
  ADD COLUMN IF NOT EXISTS har_url text,
  ADD COLUMN IF NOT EXISTS video_url text;
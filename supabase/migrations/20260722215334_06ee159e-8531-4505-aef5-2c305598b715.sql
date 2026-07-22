create table if not exists public.pixel_events (
  id uuid primary key default gen_random_uuid(),
  pixel_key text not null,
  vid text,
  event text not null,
  url text,
  referrer text,
  utm jsonb not null default '{}'::jsonb,
  props jsonb not null default '{}'::jsonb,
  ua text,
  ip_hash text,
  created_at timestamptz not null default now()
);
grant select on public.pixel_events to authenticated;
grant all on public.pixel_events to service_role;
alter table public.pixel_events enable row level security;
drop policy if exists "admins read pixel_events" on public.pixel_events;
create policy "admins read pixel_events"
  on public.pixel_events for select
  to authenticated
  using (public.has_role(auth.uid(), 'admin'));
create index if not exists pixel_events_created_at_idx on public.pixel_events (created_at desc);
create index if not exists pixel_events_key_created_idx on public.pixel_events (pixel_key, created_at desc);
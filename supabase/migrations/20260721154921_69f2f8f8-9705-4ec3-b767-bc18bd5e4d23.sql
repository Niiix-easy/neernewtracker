create table public.isolation_probe_runs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  target text not null,
  mode text not null,
  isolated boolean not null,
  failed_others text[] not null default '{}',
  reports jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

grant select, insert on public.isolation_probe_runs to authenticated;
grant all on public.isolation_probe_runs to service_role;

alter table public.isolation_probe_runs enable row level security;

create policy "admins read isolation runs"
  on public.isolation_probe_runs for select to authenticated
  using (public.has_role(auth.uid(), 'admin'));

create policy "admins insert isolation runs"
  on public.isolation_probe_runs for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'));

create index isolation_probe_runs_created_idx on public.isolation_probe_runs (created_at desc);
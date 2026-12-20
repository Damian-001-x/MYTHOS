-- MYTHOS CODEX personal archives. All write operations go through one
-- owner-checked, transactional, optimistic-concurrency RPC.

create table public.mythos_universes (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 120),
  description text not null default '' check (length(description) <= 500),
  is_sample boolean not null default false,
  revision bigint not null default 1 check (revision > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mythos_universes_owner_updated on public.mythos_universes(owner_id, updated_at desc);

create table public.mythos_entries (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  entry_type text not null,
  title text not null check (length(btrim(title)) between 1 and 120),
  status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  archived_at timestamptz,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (universe_id, id),
  unique (universe_id, position)
);
create index mythos_entries_discovery on public.mythos_entries(universe_id, entry_type, status, updated_at desc);
create index mythos_entries_title on public.mythos_entries(universe_id, lower(title));

create table public.mythos_revisions (
  universe_id uuid not null,
  entry_id text not null,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  saved_at timestamptz not null,
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (universe_id, entry_id, id),
  unique (universe_id, entry_id, position),
  foreign key (universe_id, entry_id) references public.mythos_entries(universe_id, id) on delete cascade
);

create table public.mythos_relationships (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  source_id text not null,
  target_id text not null,
  type text not null check (length(btrim(type)) between 1 and 60),
  primary key (universe_id, id),
  unique (universe_id, position),
  check (source_id <> target_id),
  foreign key (universe_id, source_id) references public.mythos_entries(universe_id, id) on delete cascade,
  foreign key (universe_id, target_id) references public.mythos_entries(universe_id, id) on delete cascade
);
create unique index mythos_relationships_unique on public.mythos_relationships(universe_id, source_id, target_id, lower(type));
create index mythos_relationships_target on public.mythos_relationships(universe_id, target_id);

create table public.mythos_collections (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  name text not null check (length(btrim(name)) between 1 and 120),
  description text not null check (length(description) <= 500),
  primary key (universe_id, id),
  unique (universe_id, position)
);
create table public.mythos_collection_entries (
  universe_id uuid not null,
  collection_id text not null,
  entry_id text not null,
  position integer not null check (position >= 0),
  primary key (universe_id, collection_id, entry_id),
  unique (universe_id, collection_id, position),
  foreign key (universe_id, collection_id) references public.mythos_collections(universe_id, id) on delete cascade,
  foreign key (universe_id, entry_id) references public.mythos_entries(universe_id, id) on delete cascade
);

alter table public.mythos_universes enable row level security;
alter table public.mythos_entries enable row level security;
alter table public.mythos_revisions enable row level security;
alter table public.mythos_relationships enable row level security;
alter table public.mythos_collections enable row level security;
alter table public.mythos_collection_entries enable row level security;

create policy mythos_universes_owner_read on public.mythos_universes for select to authenticated
  using (owner_id = (select auth.uid()));
create policy mythos_entries_owner_read on public.mythos_entries for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));
create policy mythos_revisions_owner_read on public.mythos_revisions for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));
create policy mythos_relationships_owner_read on public.mythos_relationships for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));
create policy mythos_collections_owner_read on public.mythos_collections for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));
create policy mythos_collection_entries_owner_read on public.mythos_collection_entries for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));

revoke all on public.mythos_universes, public.mythos_entries, public.mythos_revisions,
  public.mythos_relationships, public.mythos_collections, public.mythos_collection_entries
  from public, anon, authenticated;
grant select on public.mythos_universes, public.mythos_entries, public.mythos_revisions,
  public.mythos_relationships, public.mythos_collections, public.mythos_collection_entries to authenticated;

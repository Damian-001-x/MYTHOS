-- A publication is an explicit public snapshot, not a live view of a private
-- archive and not a bearer share. No existing universe becomes public. The
-- owner chooses the public title, description and exact entries each time.
create table public.mythos_publications (
  id uuid primary key default gen_random_uuid(),
  universe_id uuid not null unique references public.mythos_universes(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null check (length(btrim(title)) between 1 and 120),
  description text not null check (length(description) <= 500),
  entry_count integer not null check (entry_count between 1 and 100),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index mythos_publications_updated on public.mythos_publications(updated_at desc, id desc);
-- Retain a private state token even while unpublished. This prevents an old
-- 'not published' screen from silently recreating a page that was published
-- and then intentionally removed elsewhere.
create table public.mythos_publication_states (
  universe_id uuid primary key references public.mythos_universes(id) on delete cascade,
  version uuid not null
);
alter table public.mythos_publications enable row level security;
alter table public.mythos_publication_states enable row level security;
revoke all on public.mythos_publications, public.mythos_publication_states from public, anon, authenticated;

create function public.mythos_publish_universe(
  p_universe_id uuid, p_expected_revision bigint, p_expected_publication_version uuid,
  p_title text, p_description text, p_entry_ids text[], p_include_images boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u public.mythos_universes%rowtype;
  current_version uuid;
  items jsonb;
  payload jsonb;
  publication public.mythos_publications%rowtype;
  amount integer;
  clean_title text;
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  select * into u from public.mythos_universes
    where id = p_universe_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
  if p_expected_revision is distinct from u.revision then
    raise exception 'VERSION_CONFLICT' using errcode = '40001';
  end if;
  -- Both publishing and unpublishing lock the source universe before checking
  -- the public version. A stale tab must not replace a newly changed snapshot,
  -- or recreate one another tab intentionally unpublished.
  select s.version into current_version from public.mythos_publication_states s where s.universe_id = u.id;
  if current_version is distinct from p_expected_publication_version then
    raise exception 'PUBLICATION_CONFLICT' using errcode = '40001';
  end if;
  clean_title := btrim(p_title, U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF');
  if clean_title is null or length(clean_title) not between 1 and 120
    or public.mythos_utf16_length(clean_title) > 120
    or p_description is null or length(p_description) > 500
    or public.mythos_utf16_length(p_description) > 500
    or p_include_images is null then
    raise exception 'Invalid public title, description or image choice' using errcode = '22023';
  end if;
  amount := coalesce(cardinality(p_entry_ids), 0);
  if amount not between 1 and 100
    or (select count(distinct id) from unnest(p_entry_ids) as x(id)) <> amount then
    raise exception 'Choose between 1 and 100 distinct entries' using errcode = '22023';
  end if;
  if (select count(*) from public.mythos_entries e
      where e.universe_id = u.id and e.id = any(p_entry_ids) and e.archived_at is null) <> amount then
    raise exception 'An entry is missing, archived, or outside this universe' using errcode = '22023';
  end if;

  -- Explicit allowlist, deliberately independent of the private archive and
  -- bearer-share token format. Never include other entries, relationships,
  -- revisions, saved views, account data or future fields by default.
  select jsonb_agg(jsonb_build_object(
    'id', e.id,
    'title', e.data->'title',
    'type', e.data->'type',
    'customType', e.data->'customType',
    'summary', e.data->'summary',
    'body', e.data->'body',
    'status', e.data->'status',
    'tags', e.data->'tags',
    'aliases', e.data->'aliases',
    'fields', e.data->'fields',
    'image', case when p_include_images then e.data->'image' else '""'::jsonb end,
    'eventDate', e.data->'eventDate',
    'eventEndDate', e.data->'eventEndDate',
    'datePrecision', e.data->'datePrecision',
    'eventCalendar', e.data->'eventCalendar',
    'eventEra', e.data->'eventEra',
    'eventOrder', e.data->'eventOrder'
  ) order by e.position) into items
  from public.mythos_entries e
  where e.universe_id = u.id and e.id = any(p_entry_ids) and e.archived_at is null;
  payload := jsonb_build_object('name', clean_title, 'description', p_description, 'entries', items);
  if octet_length(payload::text) > 10000000 then
    raise exception 'Public snapshot exceeds 10 MB; select fewer entries or omit images' using errcode = '22023';
  end if;
  insert into public.mythos_publications(universe_id, owner_id, title, description, entry_count, snapshot)
  values (u.id, auth.uid(), clean_title, p_description, amount, payload)
  on conflict (universe_id) do update set
    title = excluded.title, description = excluded.description, entry_count = excluded.entry_count,
    snapshot = excluded.snapshot, updated_at = now()
  returning * into publication;
  insert into public.mythos_publication_states(universe_id, version) values (u.id, gen_random_uuid())
    on conflict (universe_id) do update set version = excluded.version returning version into current_version;
  return jsonb_build_object('id', publication.id, 'title', publication.title,
    'description', publication.description, 'entry_count', publication.entry_count, 'version', current_version,
    'published_at', publication.published_at, 'updated_at', publication.updated_at);
end $$;

create function public.mythos_my_publication(p_universe_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  if not exists (select 1 from public.mythos_universes u where u.id = p_universe_id and u.owner_id = auth.uid()) then
    raise exception 'Universe not found or access denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'version', (select s.version from public.mythos_publication_states s where s.universe_id = p_universe_id),
    'publication', (select jsonb_build_object('id', p.id, 'title', p.title, 'description', p.description,
      'entry_count', p.entry_count, 'published_at', p.published_at, 'updated_at', p.updated_at)
      from public.mythos_publications p where p.universe_id = p_universe_id and p.owner_id = auth.uid())
  );
end $$;

create function public.mythos_unpublish_universe(p_id uuid, p_expected_version uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare source_id uuid; current_version uuid;
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  select p.universe_id into source_id from public.mythos_publications p
    where p.id = p_id and p.owner_id = auth.uid();
  if not found then raise exception 'Publication not found or access denied' using errcode = '42501'; end if;
  -- Serialize with publish and recheck the snapshot under the same lock.
  perform 1 from public.mythos_universes u where u.id = source_id and u.owner_id = auth.uid() for update;
  if not found then raise exception 'Publication not found or access denied' using errcode = '42501'; end if;
  select s.version into current_version from public.mythos_publication_states s where s.universe_id = source_id;
  if current_version is null or current_version is distinct from p_expected_version then
    raise exception 'PUBLICATION_CONFLICT' using errcode = '40001';
  end if;
  delete from public.mythos_publications where id = p_id and owner_id = auth.uid();
  if not found then raise exception 'PUBLICATION_CONFLICT' using errcode = '40001'; end if;
  insert into public.mythos_publication_states(universe_id, version) values (source_id, gen_random_uuid())
    on conflict (universe_id) do update set version = excluded.version returning version into current_version;
  return current_version;
end $$;

-- Only the owner's deliberately public title and description are searched.
-- There is no search of private entries, accounts or bearer-share tokens.
create function public.mythos_search_publications(p_query text, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if p_query is null or length(p_query) > 120 or public.mythos_utf16_length(p_query) > 120
    or p_offset is null or p_offset < 0 or p_offset > 10000 then
    raise exception 'Invalid public search' using errcode = '22023';
  end if;
  return (
    with matches as materialized (
      select p.id, p.title, p.description, p.entry_count, p.published_at, p.updated_at
      from public.mythos_publications p
      where position(lower(btrim(p_query)) in lower(p.title || ' ' || p.description)) > 0
      order by p.updated_at desc, p.id desc limit 21 offset p_offset
    ), page as (select * from matches order by updated_at desc, id desc limit 20)
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'title', p.title,
        'description', p.description, 'entry_count', p.entry_count, 'published_at', p.published_at,
        'updated_at', p.updated_at) order by p.updated_at desc, p.id desc) from page p), '[]'::jsonb),
      'has_more', (select count(*) > 20 from matches)
    )
  );
end $$;

create function public.mythos_read_publication(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select p.snapshot from public.mythos_publications p where p.id = p_id
$$;

revoke all on function public.mythos_publish_universe(uuid,bigint,uuid,text,text,text[],boolean),
  public.mythos_my_publication(uuid), public.mythos_unpublish_universe(uuid,uuid),
  public.mythos_search_publications(text,integer), public.mythos_read_publication(uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_publish_universe(uuid,bigint,uuid,text,text,text[],boolean),
  public.mythos_my_publication(uuid), public.mythos_unpublish_universe(uuid,uuid) to authenticated;
grant execute on function public.mythos_search_publications(text,integer),
  public.mythos_read_publication(uuid) to anon, authenticated;
notify pgrst, 'reload schema';

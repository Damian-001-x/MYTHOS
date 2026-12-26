-- Saved archive views remain owner-scoped and participate in the same
-- transactional revision as entries. A schema-2 write can never change them:
-- cached older clients may continue editing without silently deleting views.
create table public.mythos_saved_views (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (universe_id, id),
  unique (universe_id, position)
);
alter table public.mythos_saved_views enable row level security;
create policy mythos_saved_views_owner_read on public.mythos_saved_views for select to authenticated
  using (exists (select 1 from public.mythos_universes u where u.id = universe_id and u.owner_id = (select auth.uid())));
revoke all on public.mythos_saved_views from public, anon, authenticated;
grant select on public.mythos_saved_views to authenticated;

-- JavaScript/Zod count UTF-16 code units, whereas PostgreSQL counts Unicode
-- code points. Match the browser's limits, including for non-BMP characters.
create function public.mythos_utf16_length(value text) returns integer
language sql immutable strict set search_path = '' as $$
  select length(value) + count(*) filter (where ascii(substring(value from i for 1)) > 65535)::integer
  from generate_series(1, length(value)) as chars(i)
$$;
revoke all on function public.mythos_utf16_length(text) from public, anon, authenticated;

create function public.mythos_valid_saved_views(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare view_data jsonb; seen_ids text[] := array[]::text[];
begin
  if jsonb_typeof(doc) is distinct from 'array' then return false; end if;
  if jsonb_array_length(doc) > 100 then return false; end if;
  for view_data in select value from jsonb_array_elements(doc) loop
    if jsonb_typeof(view_data) is distinct from 'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(view_data)) <> 10
      or jsonb_typeof(view_data->'id') is distinct from 'string' or length(view_data->>'id') not between 1 and 200
      or jsonb_typeof(view_data->'name') is distinct from 'string' or length(view_data->>'name') not between 1 and 80
      or (view_data->>'name') is distinct from btrim(view_data->>'name', U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF')
      or jsonb_typeof(view_data->'page') is distinct from 'string' or view_data->>'page' not in ('all','characters','worlds','factions','abilities','artifacts','lore','species','custom')
      or jsonb_typeof(view_data->'query') is distinct from 'string' or length(view_data->>'query') > 500
      or jsonb_typeof(view_data->'filterType') is distinct from 'string' or view_data->>'filterType' not in ('All types','Character','World','Faction','Ability','Artifact','Lore','Event','Species','Custom')
      or jsonb_typeof(view_data->'status') is distinct from 'string' or view_data->>'status' not in ('All statuses','Canon','Draft','Provisional','Disputed','Deprecated','Alternate')
      or jsonb_typeof(view_data->'tag') is distinct from 'string' or length(view_data->>'tag') > 40
      or jsonb_typeof(view_data->'favoritesOnly') is distinct from 'boolean'
      or jsonb_typeof(view_data->'sort') is distinct from 'string' or view_data->>'sort' not in ('Recently edited','Newest created','Name A–Z')
      or jsonb_typeof(view_data->'layout') is distinct from 'string' or view_data->>'layout' not in ('grid','list')
      or (view_data->>'page' <> 'all' and view_data->>'filterType' <> 'All types')
      or (view_data->>'id') = any(seen_ids)
    then return false; end if;
    -- Code-point checks above keep the following per-character work bounded.
    if public.mythos_utf16_length(view_data->>'id') > 200
      or public.mythos_utf16_length(view_data->>'name') > 80
      or public.mythos_utf16_length(view_data->>'query') > 500
      or public.mythos_utf16_length(view_data->>'tag') > 40
    then return false; end if;
    seen_ids := array_append(seen_ids, view_data->>'id');
  end loop;
  return true;
exception when others then return false;
end $$;
revoke all on function public.mythos_valid_saved_views(jsonb) from public, anon, authenticated;

create or replace function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); current_revision bigint; saved_id uuid; base_workspace jsonb;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if p_workspace is null or octet_length(p_workspace::text) > 20000000
    then raise exception 'Invalid archive or archive exceeds 20 MB' using errcode = '22023'; end if;
  if jsonb_typeof(p_workspace) is distinct from 'object'
    or jsonb_typeof(p_workspace->'schemaVersion') is distinct from 'number'
    or p_workspace->>'schemaVersion' not in ('2','3')
    or (p_workspace->>'schemaVersion' = '2' and p_workspace ? 'savedViews')
    or (p_workspace->>'schemaVersion' = '3' and not (p_workspace ? 'savedViews'))
    or (p_workspace->>'schemaVersion' = '3' and not public.mythos_valid_saved_views(p_workspace->'savedViews'))
  then raise exception 'Invalid saved views or archive version' using errcode = '22023'; end if;
  -- The existing validator remains the source of truth for archive fields and
  -- the 20 MB limit; savedViews remain in the document counted by that limit.
  base_workspace := jsonb_set(p_workspace, '{schemaVersion}', '2'::jsonb, false);
  if not public.mythos_valid_workspace(base_workspace) then raise exception 'Invalid archive or archive exceeds 20 MB' using errcode = '22023'; end if;
  if p_id is null then
    if p_expected_revision is not null then raise exception 'Unexpected revision' using errcode = '22023'; end if;
    insert into public.mythos_universes(owner_id, name, description, is_sample)
    values (actor, p_workspace->'universe'->>'name', p_workspace->'universe'->>'description', (p_workspace->'universe'->>'isSample')::boolean)
    returning id, revision into saved_id, current_revision;
  else
    select u.id, u.revision into saved_id, current_revision from public.mythos_universes u
      where u.id = p_id and u.owner_id = actor for update;
    if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
    if p_expected_revision is distinct from current_revision then raise exception 'VERSION_CONFLICT' using errcode = '40001'; end if;
    current_revision := current_revision + 1;
    update public.mythos_universes set name = p_workspace->'universe'->>'name',
      description = p_workspace->'universe'->>'description', is_sample = (p_workspace->'universe'->>'isSample')::boolean,
      revision = current_revision, updated_at = now() where id = saved_id;
    delete from public.mythos_collections where universe_id = saved_id;
    delete from public.mythos_entries where universe_id = saved_id;
  end if;
  insert into public.mythos_entries(universe_id,id,position,entry_type,title,status,created_at,updated_at,archived_at,data)
  select saved_id, value->>'id', (ordinality - 1)::integer, value->>'type', value->>'title', value->>'status',
    (value->>'createdAt')::timestamptz, (value->>'updatedAt')::timestamptz, (value->>'archivedAt')::timestamptz, value - 'revisions'
  from jsonb_array_elements(p_workspace->'entries') with ordinality;
  insert into public.mythos_revisions(universe_id,entry_id,id,position,saved_at,data)
  select saved_id, e.value->>'id', r.value->>'id', (r.ordinality - 1)::integer, (r.value->>'savedAt')::timestamptz, r.value
  from jsonb_array_elements(p_workspace->'entries') e(value)
  cross join lateral jsonb_array_elements(e.value->'revisions') with ordinality r(value, ordinality);
  insert into public.mythos_relationships(universe_id,id,position,source_id,target_id,type)
  select saved_id, value->>'id', (ordinality - 1)::integer, value->>'sourceId', value->>'targetId', value->>'type'
  from jsonb_array_elements(p_workspace->'relationships') with ordinality;
  insert into public.mythos_collections(universe_id,id,position,name,description)
  select saved_id, value->>'id', (ordinality - 1)::integer, value->>'name', value->>'description'
  from jsonb_array_elements(p_workspace->'collections') with ordinality;
  insert into public.mythos_collection_entries(universe_id,collection_id,entry_id,position)
  select saved_id, c.value->>'id', m.value, (m.ordinality - 1)::integer
  from jsonb_array_elements(p_workspace->'collections') c(value)
  cross join lateral jsonb_array_elements_text(c.value->'entryIds') with ordinality m(value, ordinality);
  if p_workspace->>'schemaVersion' = '3' then
    delete from public.mythos_saved_views where universe_id = saved_id;
    insert into public.mythos_saved_views(universe_id,id,position,data)
    select saved_id, value->>'id', (ordinality - 1)::integer, value
    from jsonb_array_elements(p_workspace->'savedViews') with ordinality;
  end if;
  return jsonb_build_object('id', saved_id, 'revision', current_revision);
end $$;

create or replace function public.mythos_read_universe(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.mythos_universes%rowtype; views jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into u from public.mythos_universes where id = p_id and owner_id = auth.uid();
  if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
  select coalesce(jsonb_agg(v.data order by v.position), '[]'::jsonb) into views
    from public.mythos_saved_views v where v.universe_id = u.id;
  return jsonb_build_object(
    'id', u.id, 'revision', u.revision,
    'workspace', jsonb_build_object(
      -- Older clients can still open archives with no views. Once views exist,
      -- schema 3 makes them reject rather than discard unfamiliar data.
      'schemaVersion', case when jsonb_array_length(views) > 0 then 3 else 2 end,
      'universe', jsonb_build_object('name', u.name, 'description', u.description, 'isSample', u.is_sample),
      'entries', coalesce((select jsonb_agg(e.data || jsonb_build_object('revisions',
        coalesce((select jsonb_agg(r.data order by r.position) from public.mythos_revisions r where r.universe_id = u.id and r.entry_id = e.id), '[]'::jsonb)) order by e.position)
        from public.mythos_entries e where e.universe_id = u.id), '[]'::jsonb),
      'relationships', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'sourceId', r.source_id, 'targetId', r.target_id, 'type', r.type) order by r.position)
        from public.mythos_relationships r where r.universe_id = u.id), '[]'::jsonb),
      'collections', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description,
        'entryIds', coalesce((select jsonb_agg(m.entry_id order by m.position) from public.mythos_collection_entries m where m.universe_id = u.id and m.collection_id = c.id), '[]'::jsonb)) order by c.position)
        from public.mythos_collections c where c.universe_id = u.id), '[]'::jsonb)
    ) || case when jsonb_array_length(views) > 0 then jsonb_build_object('savedViews', views) else '{}'::jsonb end
  );
end $$;

revoke all on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid) to authenticated;
notify pgrst, 'reload schema';

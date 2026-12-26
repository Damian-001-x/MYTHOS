-- Timeline and relationship-diagram views participate in the same archive
-- revision as entries. A v4 backup/response makes older clients reject data
-- they cannot understand instead of silently discarding it.
create table public.mythos_visual_views (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (universe_id, id),
  unique (universe_id, position)
);
alter table public.mythos_visual_views enable row level security;
revoke all on public.mythos_visual_views from public, anon, authenticated;

-- Match the browser's bounded, strict view schema. The workspace itself is
-- validated by the existing archive save routine; no entry data is copied here.
create function public.mythos_valid_visual_views(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  v jsonb; item jsonb; node_id text;
  ids text[] := array[]::text[]; total_nodes integer := 0;
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if jsonb_typeof(doc) is distinct from 'array' or jsonb_array_length(doc) > 100 then return false; end if;
  for v in select value from jsonb_array_elements(doc) loop
    if jsonb_typeof(v) is distinct from 'object'
      or jsonb_typeof(v->'id') is distinct from 'string' or length(v->>'id') not between 1 and 200
      or public.mythos_draft_utf16_length(v->>'id') > 200 or (v->>'id') = any(ids)
      or jsonb_typeof(v->'name') is distinct from 'string' or length(v->>'name') not between 1 and 80
      or public.mythos_draft_utf16_length(v->>'name') > 80
      or (v->>'name') is distinct from btrim(v->>'name', whitespace)
      or jsonb_typeof(v->'kind') is distinct from 'string'
    then return false; end if;
    ids := array_append(ids, v->>'id');
    if v->>'kind' = 'timeline' then
      if (select count(*) from jsonb_object_keys(v)) <> 8
        or jsonb_typeof(v->'direction') is distinct from 'string'
        or v->>'direction' not in ('Chronological', 'Reverse chronological')
        or jsonb_typeof(v->'era') is distinct from 'string' or length(v->>'era') > 120
        or jsonb_typeof(v->'calendar') is distinct from 'string' or length(v->>'calendar') > 120
        or jsonb_typeof(v->'tag') is distinct from 'string' or length(v->>'tag') > 40
        or jsonb_typeof(v->'relatedId') is distinct from 'string' or length(v->>'relatedId') > 200
        or public.mythos_draft_utf16_length(v->>'era') > 120
        or public.mythos_draft_utf16_length(v->>'calendar') > 120
        or public.mythos_draft_utf16_length(v->>'tag') > 40
        or public.mythos_draft_utf16_length(v->>'relatedId') > 200
      then return false; end if;
    elsif v->>'kind' = 'graph' then
      if (select count(*) from jsonb_object_keys(v)) <> 12
        or jsonb_typeof(v->'query') is distinct from 'string' or length(v->>'query') > 500
        or jsonb_typeof(v->'relationshipType') is distinct from 'string' or length(v->>'relationshipType') > 60
        or jsonb_typeof(v->'focusId') is distinct from 'string' or length(v->>'focusId') > 200
        or public.mythos_draft_utf16_length(v->>'query') > 500
        or public.mythos_draft_utf16_length(v->>'relationshipType') > 60
        or public.mythos_draft_utf16_length(v->>'focusId') > 200
        or jsonb_typeof(v->'pinnedIds') is distinct from 'array' or jsonb_array_length(v->'pinnedIds') > 11
        or jsonb_typeof(v->'expandedIds') is distinct from 'array' or jsonb_array_length(v->'expandedIds') > 11
        or jsonb_array_length(v->'pinnedIds') + jsonb_array_length(v->'expandedIds') > 11
        or jsonb_typeof(v->'hiddenIds') is distinct from 'array' or jsonb_array_length(v->'hiddenIds') > 5000
        or jsonb_typeof(v->'zoom') is distinct from 'number' or (v->>'zoom')::numeric not between 0.75 and 2.5
        or jsonb_typeof(v->'panX') is distinct from 'number' or (v->>'panX')::numeric not between -1000000000 and 1000000000
        or jsonb_typeof(v->'panY') is distinct from 'number' or (v->>'panY')::numeric not between -1000000000 and 1000000000
      then return false; end if;
      total_nodes := total_nodes + jsonb_array_length(v->'pinnedIds')
        + jsonb_array_length(v->'expandedIds') + jsonb_array_length(v->'hiddenIds');
      if total_nodes > 10000 then return false; end if;
      for item in
        select value from jsonb_array_elements(v->'pinnedIds')
        union all select value from jsonb_array_elements(v->'expandedIds')
        union all select value from jsonb_array_elements(v->'hiddenIds')
      loop
        if jsonb_typeof(item) is distinct from 'string' then return false; end if;
        node_id := item #>> '{}';
        if length(node_id) not between 1 and 200 or public.mythos_draft_utf16_length(node_id) > 200
          then return false; end if;
      end loop;
      -- Use a grouped check rather than repeatedly scanning a growing array.
      if exists (
        select 1 from (
          select value as id from jsonb_array_elements(v->'pinnedIds')
          union all select value from jsonb_array_elements(v->'expandedIds')
          union all select value from jsonb_array_elements(v->'hiddenIds')
        ) nodes group by id having count(*) > 1
      ) then return false; end if;
      if coalesce(v->>'focusId', '') <> '' and exists (
        select 1 from jsonb_array_elements_text(v->'hiddenIds') as h(id) where h.id = v->>'focusId'
      ) then return false; end if;
    else return false;
    end if;
  end loop;
  return true;
exception when others then return false;
end $$;
revoke all on function public.mythos_valid_visual_views(jsonb) from public, anon, authenticated;

create or replace function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_revision bigint; base_workspace jsonb; result jsonb; saved_id uuid;
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  if p_workspace is null or jsonb_typeof(p_workspace) is distinct from 'object'
    or octet_length(p_workspace::text) > 20000000 then
    raise exception 'Invalid archive or archive exceeds 20 MB' using errcode = '22023';
  end if;
  if p_id is not null then
    -- Lock before inspecting the new table, so a concurrent v4 save cannot
    -- race an older client and be silently overwritten.
    select u.revision into current_revision from public.mythos_universes u
      where u.id = p_id and u.owner_id = auth.uid() for update;
    if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
    if p_expected_revision is distinct from current_revision then
      raise exception 'VERSION_CONFLICT' using errcode = '40001';
    end if;
  end if;
  if jsonb_typeof(p_workspace->'schemaVersion') = 'number' and p_workspace->>'schemaVersion' = '4' then
    if not (p_workspace ? 'visualViews') or not public.mythos_valid_visual_views(p_workspace->'visualViews') then
      raise exception 'Invalid timeline or diagram views' using errcode = '22023';
    end if;
    -- The previous save routine validates and writes all v3 fields, checks the
    -- revision, and increments it in this same transaction.
    base_workspace := jsonb_set(p_workspace - 'visualViews', '{schemaVersion}', '3'::jsonb, false);
    result := public.mythos_save_universe_active_internal(p_id, p_expected_revision, base_workspace);
    saved_id := (result->>'id')::uuid;
    delete from public.mythos_visual_views where universe_id = saved_id;
    insert into public.mythos_visual_views(universe_id,id,position,data)
      select saved_id, value->>'id', (ordinality - 1)::integer, value
      from jsonb_array_elements(p_workspace->'visualViews') with ordinality;
    return result;
  end if;
  if p_workspace ? 'visualViews' then
    raise exception 'Archive version does not support timeline or diagram views' using errcode = '22023';
  end if;
  if p_id is not null and exists (select 1 from public.mythos_visual_views v where v.universe_id = p_id) then
    raise exception 'ARCHIVE_REQUIRES_NEWER_CLIENT' using errcode = '22023';
  end if;
  return public.mythos_save_universe_active_internal(p_id, p_expected_revision, p_workspace);
end $$;

create or replace function public.mythos_read_universe(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; views jsonb; workspace jsonb;
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  result := public.mythos_read_universe_active_internal(p_id);
  select coalesce(jsonb_agg(v.data order by v.position), '[]'::jsonb) into views
    from public.mythos_visual_views v where v.universe_id = p_id;
  if jsonb_array_length(views) = 0 then return result; end if;
  workspace := (result->'workspace') || jsonb_build_object(
    'schemaVersion', 4,
    'savedViews', coalesce(result->'workspace'->'savedViews', '[]'::jsonb),
    'visualViews', views
  );
  return jsonb_set(result, '{workspace}', workspace, false);
end $$;

revoke all on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid) to authenticated;
notify pgrst, 'reload schema';

-- Independent reusable custom-type definitions are private archive data.
-- They use schema v5, so earlier clients cannot silently strip templates.
create table public.mythos_custom_type_definitions (
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  id text not null check (length(id) between 1 and 200),
  position integer not null check (position >= 0),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  primary key (universe_id, id),
  unique (universe_id, position)
);
alter table public.mythos_custom_type_definitions enable row level security;
revoke all on public.mythos_custom_type_definitions from public, anon, authenticated;

create function public.mythos_valid_custom_type_definitions(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare
  definition jsonb; item jsonb; label text;
  ids text[] := array[]::text[]; labels text[];
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if jsonb_typeof(doc) is distinct from 'array' or jsonb_array_length(doc) > 100 then return false; end if;
  for definition in select value from jsonb_array_elements(doc) loop
    if jsonb_typeof(definition) is distinct from 'object'
      or (select count(*) from jsonb_object_keys(definition)) <> 4
      or jsonb_typeof(definition->'id') is distinct from 'string'
      or length(definition->>'id') not between 1 and 200
      or public.mythos_draft_utf16_length(definition->>'id') > 200
      or (definition->>'id') = any(ids)
      or jsonb_typeof(definition->'name') is distinct from 'string'
      or length(definition->>'name') not between 1 and 60
      or public.mythos_draft_utf16_length(definition->>'name') > 60
      or definition->>'name' is distinct from btrim(definition->>'name', whitespace)
      or strpos(definition->>'name', E'\n') > 0 or strpos(definition->>'name', E'\r') > 0
      or jsonb_typeof(definition->'icon') is distinct from 'string'
      or definition->>'icon' not in ('star','book','compass','shield','flame','gem')
      or jsonb_typeof(definition->'fields') is distinct from 'array'
      or jsonb_array_length(definition->'fields') > 30
    then return false; end if;
    ids := array_append(ids, definition->>'id');
    labels := array[]::text[];
    for item in select value from jsonb_array_elements(definition->'fields') loop
      if jsonb_typeof(item) is distinct from 'string' then return false; end if;
      label := item #>> '{}';
      if length(label) not between 1 and 60 or public.mythos_draft_utf16_length(label) > 60
        or label is distinct from btrim(label, whitespace) or label = any(labels)
        or strpos(label, E'\n') > 0 or strpos(label, E'\r') > 0
      then return false; end if;
      labels := array_append(labels, label);
    end loop;
  end loop;
  return true;
exception when others then return false;
end $$;
revoke all on function public.mythos_valid_custom_type_definitions(jsonb) from public, anon, authenticated;

-- Only this new wrapper can reach the previous guarded implementation. Lock
-- the universe before checking for templates so an old write cannot race a v5
-- save, and keep every update in the same revision and transaction.
alter function public.mythos_save_universe(uuid,bigint,jsonb) rename to mythos_save_universe_v4_internal;
alter function public.mythos_read_universe(uuid) rename to mythos_read_universe_v4_internal;
revoke all on function public.mythos_save_universe_v4_internal(uuid,bigint,jsonb),
  public.mythos_read_universe_v4_internal(uuid) from public, anon, authenticated;

create function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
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
    select u.revision into current_revision from public.mythos_universes u
      where u.id = p_id and u.owner_id = auth.uid() for update;
    if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
    if p_expected_revision is distinct from current_revision then
      raise exception 'VERSION_CONFLICT' using errcode = '40001';
    end if;
  end if;
  if jsonb_typeof(p_workspace->'schemaVersion') = 'number' and p_workspace->>'schemaVersion' = '5' then
    if not (p_workspace ? 'customTypeDefinitions')
      or not public.mythos_valid_custom_type_definitions(p_workspace->'customTypeDefinitions') then
      raise exception 'Invalid custom type definitions' using errcode = '22023';
    end if;
    base_workspace := jsonb_set(p_workspace - 'customTypeDefinitions', '{schemaVersion}', '4'::jsonb, false);
    result := public.mythos_save_universe_v4_internal(p_id, p_expected_revision, base_workspace);
    saved_id := (result->>'id')::uuid;
    delete from public.mythos_custom_type_definitions where universe_id = saved_id;
    insert into public.mythos_custom_type_definitions(universe_id,id,position,data)
      select saved_id, value->>'id', (ordinality - 1)::integer, value
      from jsonb_array_elements(p_workspace->'customTypeDefinitions') with ordinality;
    return result;
  end if;
  if p_workspace ? 'customTypeDefinitions' then
    raise exception 'Archive version does not support custom type definitions' using errcode = '22023';
  end if;
  if p_id is not null and exists (
    select 1 from public.mythos_custom_type_definitions d where d.universe_id = p_id
  ) then raise exception 'ARCHIVE_REQUIRES_NEWER_CLIENT' using errcode = '22023'; end if;
  return public.mythos_save_universe_v4_internal(p_id, p_expected_revision, p_workspace);
end $$;

create function public.mythos_read_universe(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare result jsonb; definitions jsonb; workspace jsonb;
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  result := public.mythos_read_universe_v4_internal(p_id);
  select coalesce(jsonb_agg(d.data order by d.position), '[]'::jsonb) into definitions
    from public.mythos_custom_type_definitions d where d.universe_id = p_id;
  if jsonb_array_length(definitions) = 0 then return result; end if;
  workspace := (result->'workspace') || jsonb_build_object(
    'schemaVersion', 5,
    'savedViews', coalesce(result->'workspace'->'savedViews', '[]'::jsonb),
    'visualViews', coalesce(result->'workspace'->'visualViews', '[]'::jsonb),
    'customTypeDefinitions', definitions
  );
  return jsonb_set(result, '{workspace}', workspace, false);
end $$;

revoke all on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid) to authenticated;
notify pgrst, 'reload schema';

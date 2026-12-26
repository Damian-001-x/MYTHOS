create function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); current_revision bigint; saved_id uuid;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not public.mythos_valid_workspace(p_workspace) then raise exception 'Invalid archive or archive exceeds 20 MB' using errcode = '22023'; end if;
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
  return jsonb_build_object('id', saved_id, 'revision', current_revision);
end $$;

create function public.mythos_read_universe(p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare u public.mythos_universes%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into u from public.mythos_universes where id = p_id and owner_id = auth.uid();
  if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
  return jsonb_build_object(
    'id', u.id, 'revision', u.revision,
    'workspace', jsonb_build_object(
      'schemaVersion', 2,
      'universe', jsonb_build_object('name', u.name, 'description', u.description, 'isSample', u.is_sample),
      'entries', coalesce((select jsonb_agg(e.data || jsonb_build_object('revisions',
        coalesce((select jsonb_agg(r.data order by r.position) from public.mythos_revisions r where r.universe_id = u.id and r.entry_id = e.id), '[]'::jsonb)) order by e.position)
        from public.mythos_entries e where e.universe_id = u.id), '[]'::jsonb),
      'relationships', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'sourceId', r.source_id, 'targetId', r.target_id, 'type', r.type) order by r.position)
        from public.mythos_relationships r where r.universe_id = u.id), '[]'::jsonb),
      'collections', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'description', c.description,
        'entryIds', coalesce((select jsonb_agg(m.entry_id order by m.position) from public.mythos_collection_entries m where m.universe_id = u.id and m.collection_id = c.id), '[]'::jsonb)) order by c.position)
        from public.mythos_collections c where c.universe_id = u.id), '[]'::jsonb)
    )
  );
end $$;

revoke all on function public.mythos_valid_snapshot(jsonb), public.mythos_valid_workspace(jsonb),
  public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid) from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid) to authenticated;

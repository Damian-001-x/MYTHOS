-- A share is an explicit, immutable snapshot of selected entries. The table is
-- never directly accessible to browser roles; a bearer link only reads its own
-- snapshot. Revocation or universe deletion immediately disables the link.
create table public.mythos_shares (
  id uuid primary key default gen_random_uuid(),
  universe_id uuid not null references public.mythos_universes(id) on delete cascade,
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  entry_count integer not null check (entry_count between 1 and 100),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object')
);
create index mythos_shares_universe on public.mythos_shares(universe_id, created_at desc);
alter table public.mythos_shares enable row level security;
revoke all on public.mythos_shares from public, anon, authenticated;

create function public.mythos_create_share(
  p_universe_id uuid, p_expected_revision bigint, p_entry_ids text[],
  p_include_images boolean, p_expiry_days integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  u public.mythos_universes%rowtype;
  items jsonb;
  payload jsonb;
  share public.mythos_shares%rowtype;
  amount integer;
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select * into u from public.mythos_universes
    where id = p_universe_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
  if p_expected_revision is distinct from u.revision then
    raise exception 'VERSION_CONFLICT' using errcode = '40001';
  end if;
  if p_include_images is null or p_expiry_days is null or p_expiry_days not in (0, 1, 7, 30) then
    raise exception 'Invalid sharing options' using errcode = '22023';
  end if;
  amount := coalesce(cardinality(p_entry_ids), 0);
  if amount not between 1 and 100 or
     (select count(distinct id) from unnest(p_entry_ids) as x(id)) <> amount then
    raise exception 'Choose between 1 and 100 distinct entries' using errcode = '22023';
  end if;
  if (select count(*) from public.mythos_shares s where s.universe_id = u.id) >= 25 then
    raise exception 'This universe has reached its 25-share limit; revoke a link first' using errcode = '22023';
  end if;
  if (select count(*) from public.mythos_entries e
      where e.universe_id = u.id and e.id = any(p_entry_ids) and e.archived_at is null) <> amount then
    raise exception 'An entry is missing, archived, or outside this universe' using errcode = '22023';
  end if;

  -- Explicit allowlist: no revisions, archived entries, other entries, private
  -- relationships, account details, or future fields can leak into a share.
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

  payload := jsonb_build_object('name', u.name, 'entries', items);
  if octet_length(payload::text) > 10000000 then
    raise exception 'Selected share exceeds 10 MB; select fewer entries or omit images' using errcode = '22023';
  end if;
  insert into public.mythos_shares(universe_id, owner_id, expires_at, entry_count, snapshot)
  values (u.id, auth.uid(), case when p_expiry_days = 0 then null else now() + make_interval(days => p_expiry_days) end, amount, payload)
  returning * into share;
  return jsonb_build_object('id', share.id, 'created_at', share.created_at,
    'expires_at', share.expires_at, 'entry_count', share.entry_count);
end $$;

create function public.mythos_list_shares(p_universe_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if not exists (select 1 from public.mythos_universes where id = p_universe_id and owner_id = auth.uid()) then
    raise exception 'Universe not found or access denied' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'created_at', s.created_at,
      'expires_at', s.expires_at, 'entry_count', s.entry_count) order by s.created_at desc)
    from public.mythos_shares s where s.universe_id = p_universe_id and s.owner_id = auth.uid()), '[]'::jsonb);
end $$;

create function public.mythos_revoke_share(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  delete from public.mythos_shares where id = p_id and owner_id = auth.uid();
  if not found then raise exception 'Share not found or access denied' using errcode = '42501'; end if;
end $$;

create function public.mythos_read_share(p_id uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select s.snapshot from public.mythos_shares s
  where s.id = p_id and (s.expires_at is null or s.expires_at > now())
$$;

revoke all on function public.mythos_create_share(uuid,bigint,text[],boolean,integer),
  public.mythos_list_shares(uuid), public.mythos_revoke_share(uuid), public.mythos_read_share(uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_create_share(uuid,bigint,text[],boolean,integer),
  public.mythos_list_shares(uuid), public.mythos_revoke_share(uuid) to authenticated;
grant execute on function public.mythos_read_share(uuid) to anon, authenticated;

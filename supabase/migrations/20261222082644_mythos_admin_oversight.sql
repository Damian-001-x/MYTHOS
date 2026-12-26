-- Account suspension uses the same auth.users.banned_until field as Supabase
-- Auth's ban, with a separate ownership marker so the console never clears a
-- ban changed elsewhere. These writes and their audit records are atomic. Auth
-- does not revoke an already-issued access token merely by setting this field;
-- the MYTHOS-specific RLS/RPC guards below check it on every new request.
create table public.mythos_admin_suspensions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  applied_until timestamptz not null,
  actor_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.mythos_admin_suspensions enable row level security;
revoke all on public.mythos_admin_suspensions from public, anon, authenticated;

alter table public.mythos_admin_audit add column target_user_id uuid;
alter table public.mythos_admin_audit drop constraint mythos_admin_audit_action_check;
alter table public.mythos_admin_audit add constraint mythos_admin_audit_action_check check (action in (
  'cleanup_expired_shares', 'cleanup_stale_ai_usage', 'pause_ai_requests', 'resume_ai_requests',
  'update_ai_limits', 'enable_ai_provider', 'disable_ai_provider',
  'configure_ai_slot', 'remove_ai_slot', 'suspend_account', 'reactivate_account', 'release_suspension_record'
));

-- This helper only reports the caller's own access. Do not require email
-- confirmation here: existing archive access allowed unconfirmed accounts.
create function public.mythos_account_access_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u where u.id = auth.uid()
      and (u.banned_until is null or u.banned_until <= now())
  )
$$;
revoke all on function public.mythos_account_access_allowed() from public, anon, authenticated;
grant execute on function public.mythos_account_access_allowed() to authenticated;

-- Restrictive policies compose with the existing owner policies; they do not
-- grant administrators access to anyone else's rows. Check all readable
-- archive tables, not just the top-level universe list.
create policy mythos_universes_active_account on public.mythos_universes as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_entries_active_account on public.mythos_entries as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_revisions_active_account on public.mythos_revisions as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_relationships_active_account on public.mythos_relationships as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_collections_active_account on public.mythos_collections as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_collection_entries_active_account on public.mythos_collection_entries as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));
create policy mythos_saved_views_active_account on public.mythos_saved_views as restrictive
  for select to authenticated using ((select public.mythos_account_access_allowed()));

-- SECURITY DEFINER RPCs bypass RLS, so each owner operation also needs a guard.
-- Preserve the existing implementations and parameter names for old clients.
-- The bearer-link reader intentionally remains public, even after suspension.
alter function public.mythos_save_universe(uuid,bigint,jsonb) rename to mythos_save_universe_active_internal;
alter function public.mythos_read_universe(uuid) rename to mythos_read_universe_active_internal;
alter function public.mythos_delete_universe(uuid,bigint) rename to mythos_delete_universe_active_internal;
alter function public.mythos_create_share(uuid,bigint,text[],boolean,integer) rename to mythos_create_share_active_internal;
alter function public.mythos_list_shares(uuid) rename to mythos_list_shares_active_internal;
alter function public.mythos_revoke_share(uuid) rename to mythos_revoke_share_active_internal;
revoke all on function public.mythos_save_universe_active_internal(uuid,bigint,jsonb),
  public.mythos_read_universe_active_internal(uuid), public.mythos_delete_universe_active_internal(uuid,bigint),
  public.mythos_create_share_active_internal(uuid,bigint,text[],boolean,integer),
  public.mythos_list_shares_active_internal(uuid), public.mythos_revoke_share_active_internal(uuid)
  from public, anon, authenticated;

create function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  return public.mythos_save_universe_active_internal(p_id, p_expected_revision, p_workspace);
end $$;
create function public.mythos_read_universe(p_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  return public.mythos_read_universe_active_internal(p_id);
end $$;
create function public.mythos_delete_universe(p_id uuid, p_expected_revision bigint)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  perform public.mythos_delete_universe_active_internal(p_id, p_expected_revision);
end $$;
create function public.mythos_create_share(
  p_universe_id uuid, p_expected_revision bigint, p_entry_ids text[],
  p_include_images boolean, p_expiry_days integer
) returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  return public.mythos_create_share_active_internal(
    p_universe_id, p_expected_revision, p_entry_ids, p_include_images, p_expiry_days
  );
end $$;
create function public.mythos_list_shares(p_universe_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  return public.mythos_list_shares_active_internal(p_universe_id);
end $$;
create function public.mythos_revoke_share(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() then
    raise exception 'Account access is suspended or unavailable' using errcode = '42501';
  end if;
  perform public.mythos_revoke_share_active_internal(p_id);
end $$;
revoke all on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid),
  public.mythos_delete_universe(uuid,bigint), public.mythos_create_share(uuid,bigint,text[],boolean,integer),
  public.mythos_list_shares(uuid), public.mythos_revoke_share(uuid) from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb), public.mythos_read_universe(uuid),
  public.mythos_delete_universe(uuid,bigint), public.mythos_create_share(uuid,bigint,text[],boolean,integer),
  public.mythos_list_shares(uuid), public.mythos_revoke_share(uuid) to authenticated;

-- Search the whole account table with a bounded page and literal email search.
-- Results contain account metadata only, never archive data or share links.
create function public.mythos_admin_search_accounts(p_query text, p_status text, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_query is null or length(p_query) > 100 or p_status is null
    or p_status not in ('all', 'confirmed', 'unconfirmed', 'suspended')
    or p_offset is null or p_offset < 0 or p_offset > 1000000 then
    raise exception 'Invalid account search' using errcode = '22023';
  end if;
  return (
    with matches as materialized (
      select u.id, u.email, u.created_at, u.email_confirmed_at, u.last_sign_in_at, u.banned_until,
        s.user_id as managed_id, s.applied_until,
        (u.id = auth.uid() or lower(coalesce(u.email, '')) = 'omnigodxgamez@gmail.com') as protected
      from auth.users u left join public.mythos_admin_suspensions s on s.user_id = u.id
      where position(lower(btrim(p_query)) in lower(coalesce(u.email, ''))) > 0
        and (p_status = 'all'
          or (p_status = 'confirmed' and u.email_confirmed_at is not null)
          or (p_status = 'unconfirmed' and u.email_confirmed_at is null)
          or (p_status = 'suspended' and u.banned_until > now()))
      order by u.created_at desc nulls last, u.id desc
      limit 26 offset p_offset
    ), page as (select * from matches order by created_at desc nulls last, id desc limit 25)
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'email', p.email, 'created_at', p.created_at,
        'confirmed', p.email_confirmed_at is not null, 'last_sign_in_at', p.last_sign_in_at,
        'suspended', coalesce(p.banned_until > now(), false), 'banned_until', p.banned_until,
        'protected', p.protected,
        'ban_source', case
          when p.managed_id is not null and p.banned_until is not distinct from p.applied_until then 'console'
          when p.managed_id is not null then 'changed'
          when p.banned_until > now() then 'external'
          else 'none' end
      ) order by p.created_at desc nulls last, p.id desc) from page p), '[]'::jsonb),
      'has_more', (select count(*) > 25 from matches)
    )
  );
end $$;
revoke all on function public.mythos_admin_search_accounts(text,text,integer) from public, anon, authenticated;
grant execute on function public.mythos_admin_search_accounts(text,text,integer) to authenticated;

-- A console suspension lasts at most 100 years and can be explicitly removed.
-- Never modify the administrator, a changed email, or a ban owned/changed by
-- another system. Row locks serialize operations on the same account.
create function public.mythos_admin_set_account_suspended(
  p_user_id uuid, p_expected_email text, p_suspended boolean
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  target_id uuid;
  target_email text;
  current_ban timestamptz;
  managed_until timestamptz;
  has_marker boolean;
  next_until timestamptz;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_user_id is null or p_suspended is null then
    raise exception 'A valid account and action are required' using errcode = '22023';
  end if;
  select u.id, u.email, u.banned_until into target_id, target_email, current_ban
    from auth.users u where u.id = p_user_id for update;
  if not found then raise exception 'Account not found' using errcode = '22023'; end if;
  if target_id = auth.uid() or lower(coalesce(target_email, '')) = 'omnigodxgamez@gmail.com' then
    raise exception 'The administrator account is protected' using errcode = '42501';
  end if;
  if target_email is distinct from p_expected_email then
    raise exception 'Account changed; refresh before taking action' using errcode = '40001';
  end if;
  select s.applied_until into managed_until from public.mythos_admin_suspensions s
    where s.user_id = target_id for update;
  has_marker := found;
  if p_suspended then
    if has_marker and current_ban is not distinct from managed_until and current_ban > now() then
      return jsonb_build_object('changed', false, 'suspended', true, 'banned_until', current_ban);
    end if;
    if has_marker or current_ban > now() then
      raise exception 'The account ban is managed or changed elsewhere' using errcode = '40001';
    end if;
    next_until := now() + interval '100 years';
    update auth.users set banned_until = next_until where id = target_id;
    insert into public.mythos_admin_suspensions(user_id, applied_until, actor_id)
      values (target_id, next_until, auth.uid());
  else
    if not has_marker or current_ban is distinct from managed_until then
      raise exception 'The account ban is managed or changed elsewhere' using errcode = '40001';
    end if;
    update auth.users set banned_until = null where id = target_id;
    delete from public.mythos_admin_suspensions where user_id = target_id;
    next_until := null;
  end if;
  insert into public.mythos_admin_audit(actor_id, action, affected, target_user_id)
    values (auth.uid(), case when p_suspended then 'suspend_account' else 'reactivate_account' end, 1, target_id);
  return jsonb_build_object('changed', true, 'suspended', p_suspended, 'banned_until', next_until);
end $$;
revoke all on function public.mythos_admin_set_account_suspended(uuid,text,boolean) from public, anon, authenticated;
grant execute on function public.mythos_admin_set_account_suspended(uuid,text,boolean) to authenticated;

-- If a console ban was independently changed, release only the console's
-- ownership record after review. This never changes auth.users.banned_until:
-- an external ban remains in force and cannot be removed from this console.
create function public.mythos_admin_release_suspension_record(p_user_id uuid, p_expected_email text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare target_id uuid; target_email text; current_ban timestamptz; managed_until timestamptz;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_user_id is null then raise exception 'A valid account is required' using errcode = '22023'; end if;
  select u.id, u.email, u.banned_until into target_id, target_email, current_ban
    from auth.users u where u.id = p_user_id for update;
  if not found then raise exception 'Account not found' using errcode = '22023'; end if;
  if target_id = auth.uid() or lower(coalesce(target_email, '')) = 'omnigodxgamez@gmail.com' then
    raise exception 'The administrator account is protected' using errcode = '42501';
  end if;
  if target_email is distinct from p_expected_email then
    raise exception 'Account changed; refresh before taking action' using errcode = '40001';
  end if;
  select s.applied_until into managed_until from public.mythos_admin_suspensions s
    where s.user_id = target_id for update;
  if not found or current_ban is not distinct from managed_until then
    raise exception 'The account ban has not changed outside the console' using errcode = '40001';
  end if;
  delete from public.mythos_admin_suspensions where user_id = target_id;
  insert into public.mythos_admin_audit(actor_id, action, affected, target_user_id)
    values (auth.uid(), 'release_suspension_record', 1, target_id);
  return true;
end $$;
revoke all on function public.mythos_admin_release_suspension_record(uuid,text) from public, anon, authenticated;
grant execute on function public.mythos_admin_release_suspension_record(uuid,text) to authenticated;

-- Point-in-time counts and 14 UTC days of aggregate activity. Archive creation
-- counts include only archives that still exist; this is not an event log.
create function public.mythos_admin_diagnostics() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today_utc date := (now() at time zone 'UTC')::date;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'generated_at', now(),
    'suspended_accounts', (select count(*) from auth.users where banned_until > now()),
    'recent_signins', (select count(*) from auth.users where last_sign_in_at >= now() - interval '24 hours'),
    'revisions', (select count(*) from public.mythos_revisions),
    'saved_views', (select count(*) from public.mythos_saved_views),
    'shares_expiring_7d', (select count(*) from public.mythos_shares
      where expires_at > now() and expires_at <= now() + interval '7 days'),
    'stale_ai_user_rows', (select count(*) from public.mythos_ai_usage where usage_day < today_utc - 30),
    'stale_ai_day_rows', (select count(*) from public.mythos_ai_budget where usage_day < today_utc - 30),
    'archive_storage_bytes', (select sum(pg_total_relation_size(t.name::regclass)) from (values
      ('public.mythos_universes'), ('public.mythos_entries'), ('public.mythos_revisions'),
      ('public.mythos_relationships'), ('public.mythos_collections'), ('public.mythos_collection_entries'),
      ('public.mythos_saved_views'), ('public.mythos_shares')
    ) as t(name)),
    'history', (
      with accounts as (
        select (u.created_at at time zone 'UTC')::date as day, count(*) as amount
        from auth.users u where u.created_at >= ((today_utc - 13)::timestamp at time zone 'UTC')
        group by 1
      ), archives as (
        select (u.created_at at time zone 'UTC')::date as day, count(*) as amount
        from public.mythos_universes u where u.created_at >= ((today_utc - 13)::timestamp at time zone 'UTC')
        group by 1
      )
      select coalesce(jsonb_agg(jsonb_build_object('day', (today_utc - g.n)::text,
        'accounts', coalesce(a.amount, 0), 'archives', coalesce(w.amount, 0),
        'ai_claims', coalesce(b.requests, 0)) order by g.n desc), '[]'::jsonb)
      from generate_series(0, 13) as g(n)
      left join accounts a on a.day = today_utc - g.n
      left join archives w on w.day = today_utc - g.n
      left join public.mythos_ai_budget b on b.usage_day = today_utc - g.n
    )
  );
end $$;
revoke all on function public.mythos_admin_diagnostics() from public, anon, authenticated;
grant execute on function public.mythos_admin_diagnostics() to authenticated;

-- Identical fixed cutoff to automatic quota housekeeping; never delete current
-- or recent counts, prompts, archives, accounts, or shares. No caller-supplied
-- cutoff is accepted. Both counts and the audit record commit together.
create function public.mythos_admin_cleanup_stale_ai_usage() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare today_utc date := (now() at time zone 'UTC')::date; user_rows integer; day_rows integer;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  delete from public.mythos_ai_usage where usage_day < today_utc - 30;
  get diagnostics user_rows = row_count;
  delete from public.mythos_ai_budget where usage_day < today_utc - 30;
  get diagnostics day_rows = row_count;
  insert into public.mythos_admin_audit(actor_id, action, affected, details)
    values (auth.uid(), 'cleanup_stale_ai_usage', user_rows + day_rows,
      jsonb_build_object('user_rows', user_rows, 'day_rows', day_rows));
  return jsonb_build_object('user_rows', user_rows, 'day_rows', day_rows);
end $$;
revoke all on function public.mythos_admin_cleanup_stale_ai_usage() from public, anon, authenticated;
grant execute on function public.mythos_admin_cleanup_stale_ai_usage() to authenticated;

-- Cursor-based history, filtered by a fixed category allowlist. Only known
-- metadata keys are returned. The target email is its current value, not a
-- permanent copy; UUID remains as a reference if an account is later removed.
create function public.mythos_admin_audit_history(p_before bigint, p_category text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if (p_before is not null and p_before <= 0) or p_category is null
    or p_category not in ('all', 'accounts', 'maintenance', 'ai') then
    raise exception 'Invalid audit filter' using errcode = '22023';
  end if;
  return (
    with matches as materialized (
      select a.* from public.mythos_admin_audit a
      where (p_before is null or a.id < p_before)
        and (p_category = 'all'
          or (p_category = 'accounts' and a.action in ('suspend_account', 'reactivate_account', 'release_suspension_record'))
          or (p_category = 'maintenance' and a.action in ('cleanup_expired_shares', 'cleanup_stale_ai_usage'))
          or (p_category = 'ai' and a.action in ('pause_ai_requests', 'resume_ai_requests',
            'update_ai_limits', 'enable_ai_provider', 'disable_ai_provider', 'configure_ai_slot', 'remove_ai_slot')))
      order by a.id desc limit 26
    ), page as (select * from matches order by id desc limit 25)
    select jsonb_build_object(
      'items', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.id, 'action', p.action, 'affected', p.affected, 'created_at', p.created_at,
        'actor_email', actor.email, 'target_user_id', p.target_user_id, 'target_email', target.email,
        'details', jsonb_strip_nulls(jsonb_build_object(
          'provider', case when p.details->>'provider' in ('gemini', 'openai', 'anthropic') then p.details->'provider' end,
          'account_limit', case when jsonb_typeof(p.details->'account_limit') = 'number' then p.details->'account_limit' end,
          'global_limit', case when jsonb_typeof(p.details->'global_limit') = 'number' then p.details->'global_limit' end,
          'user_rows', case when jsonb_typeof(p.details->'user_rows') = 'number' then p.details->'user_rows' end,
          'day_rows', case when jsonb_typeof(p.details->'day_rows') = 'number' then p.details->'day_rows' end
        ))
      ) order by p.id desc) from page p
        left join auth.users actor on actor.id = p.actor_id
        left join auth.users target on target.id = p.target_user_id), '[]'::jsonb),
      'next_before', case when (select count(*) from matches) > 25 then (select min(id) from page) else null end
    )
  );
end $$;
revoke all on function public.mythos_admin_audit_history(bigint,text) from public, anon, authenticated;
grant execute on function public.mythos_admin_audit_history(bigint,text) to authenticated;

notify pgrst, 'reload schema';

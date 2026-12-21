-- Administrative access is determined from the authenticated database user,
-- not from a browser-supplied email, user metadata, or an unverified JWT claim.
-- The account is not created here: its owner registers and confirms their email.
create function public.mythos_is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and lower(u.email) = 'omnigodxgamez@gmail.com'
      and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  )
$$;
revoke all on function public.mythos_is_super_admin() from public, anon, authenticated;
grant execute on function public.mythos_is_super_admin() to authenticated;

-- No prompt, response, archive content, or share token is logged here.
create table public.mythos_admin_audit (
  id bigint generated always as identity primary key,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (action in ('cleanup_expired_shares', 'pause_ai_requests', 'resume_ai_requests')),
  affected integer not null check (affected >= 0),
  created_at timestamptz not null default now()
);
alter table public.mythos_admin_audit enable row level security;
revoke all on public.mythos_admin_audit from public, anon, authenticated;

-- An emergency control stops new AI claims across all serverless instances.
-- Requests already sent to the provider cannot be recalled.
create table public.mythos_admin_controls (
  singleton boolean primary key default true check (singleton),
  ai_enabled boolean not null default true,
  changed_at timestamptz not null default now()
);
insert into public.mythos_admin_controls(singleton, ai_enabled) values (true, true);
alter table public.mythos_admin_controls enable row level security;
revoke all on public.mythos_admin_controls from public, anon, authenticated;

-- Fixed daily budgets are enforced in the database, including across serverless
-- instances. A failed provider request still consumes a claim. These tables
-- contain only per-day request counts, never the submitted prompt or response.
create table public.mythos_ai_budget (
  usage_day date primary key,
  requests integer not null check (requests between 0 and 100)
);
create table public.mythos_ai_usage (
  usage_day date not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  requests integer not null check (requests between 0 and 10),
  primary key (usage_day, user_id)
);
alter table public.mythos_ai_budget enable row level security;
alter table public.mythos_ai_usage enable row level security;
revoke all on public.mythos_ai_budget, public.mythos_ai_usage from public, anon, authenticated;

create function public.mythos_claim_ai_request() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  today date := (now() at time zone 'UTC')::date;
  global_count integer;
  user_count integer;
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  ) then raise exception 'A confirmed account is required' using errcode = '42501'; end if;
  perform 1 from public.mythos_admin_controls c where c.singleton and c.ai_enabled for share;
  if not found then raise exception 'AI requests are paused by the administrator' using errcode = 'P0001'; end if;

  -- Lock the global row before the user row on every claim, so concurrent
  -- requests cannot exceed the limits or deadlock by reversing lock order.
  insert into public.mythos_ai_budget as b (usage_day, requests) values (today, 1)
  on conflict (usage_day) do update set requests = b.requests + 1 where b.requests < 100
  returning requests into global_count;
  if global_count is null then raise exception 'The daily AI budget has been reached' using errcode = 'P0001'; end if;

  insert into public.mythos_ai_usage as u (usage_day, user_id, requests) values (today, actor, 1)
  on conflict (usage_day, user_id) do update set requests = u.requests + 1 where u.requests < 10
  returning requests into user_count;
  if user_count is null then raise exception 'Your daily AI request limit has been reached' using errcode = 'P0001'; end if;

  -- Bound retention of usage metadata. This does not store or delete prompts.
  delete from public.mythos_ai_usage where usage_day < today - 30;
  delete from public.mythos_ai_budget where usage_day < today - 30;
  return jsonb_build_object('remaining', 10 - user_count);
end $$;
revoke all on function public.mythos_claim_ai_request() from public, anon, authenticated;
grant execute on function public.mythos_claim_ai_request() to authenticated;

-- The admin receives aggregate health numbers and a short account roster,
-- never private lore, universe names, share tokens, or share snapshots.
create function public.mythos_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'generated_at', now(),
    'accounts', (select count(*) from auth.users),
    'confirmed_accounts', (select count(*) from auth.users where email_confirmed_at is not null),
    'universes', (select count(*) from public.mythos_universes),
    'entries', (select count(*) from public.mythos_entries),
    'updates_24h', (select count(*) from public.mythos_universes where updated_at >= now() - interval '24 hours'),
    'active_shares', (select count(*) from public.mythos_shares where expires_at is null or expires_at > now()),
    'expired_shares', (select count(*) from public.mythos_shares where expires_at is not null and expires_at <= now()),
    'ai_enabled', coalesce((select ai_enabled from public.mythos_admin_controls where singleton), false),
    'ai_requests_today', coalesce((select requests from public.mythos_ai_budget where usage_day = (now() at time zone 'UTC')::date), 0),
    'recent_accounts', coalesce((
      select jsonb_agg(jsonb_build_object('email', a.email, 'created_at', a.created_at,
        'confirmed', a.email_confirmed_at is not null, 'last_sign_in_at', a.last_sign_in_at)
        order by a.created_at desc)
      from (select email, created_at, email_confirmed_at, last_sign_in_at
        from auth.users order by created_at desc limit 20) a
    ), '[]'::jsonb),
    'recent_actions', coalesce((
      select jsonb_agg(jsonb_build_object('action', a.action, 'affected', a.affected,
        'created_at', a.created_at) order by a.created_at desc)
      from (select action, affected, created_at from public.mythos_admin_audit
        order by created_at desc limit 20) a
    ), '[]'::jsonb)
  );
end $$;
revoke all on function public.mythos_admin_overview() from public, anon, authenticated;
grant execute on function public.mythos_admin_overview() to authenticated;

-- Only links that are already unreadable because they have expired are removed.
-- The browser asks for confirmation; authorization is checked again here.
create function public.mythos_admin_cleanup_expired_shares() returns integer
language plpgsql security definer set search_path = '' as $$
declare removed integer;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  delete from public.mythos_shares where expires_at is not null and expires_at <= now();
  get diagnostics removed = row_count;
  insert into public.mythos_admin_audit(actor_id, action, affected)
    values (auth.uid(), 'cleanup_expired_shares', removed);
  return removed;
end $$;
revoke all on function public.mythos_admin_cleanup_expired_shares() from public, anon, authenticated;
grant execute on function public.mythos_admin_cleanup_expired_shares() to authenticated;

create function public.mythos_admin_set_ai_enabled(p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare previous boolean;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_enabled is null then raise exception 'A valid AI state is required' using errcode = '22023'; end if;
  select ai_enabled into previous from public.mythos_admin_controls where singleton for update;
  if not found then raise exception 'AI controls are unavailable' using errcode = '55000'; end if;
  if previous is distinct from p_enabled then
    update public.mythos_admin_controls set ai_enabled = p_enabled, changed_at = now() where singleton;
    insert into public.mythos_admin_audit(actor_id, action, affected)
    values (auth.uid(), case when p_enabled then 'resume_ai_requests' else 'pause_ai_requests' end, 1);
  end if;
  return p_enabled;
end $$;
revoke all on function public.mythos_admin_set_ai_enabled(boolean) from public, anon, authenticated;
grant execute on function public.mythos_admin_set_ai_enabled(boolean) to authenticated;

-- Close a legacy-client edge case: a schema-2 write preserves existing views,
-- so the combined schema-3 document (not just the incoming payload) must fit
-- under the 20 MB limit. The original function still validates and writes.
alter function public.mythos_save_universe(uuid,bigint,jsonb) rename to mythos_save_universe_v3_internal;
revoke all on function public.mythos_save_universe_v3_internal(uuid,bigint,jsonb) from public, anon, authenticated;
create function public.mythos_save_universe(p_id uuid, p_expected_revision bigint, p_workspace jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare current_revision bigint; preserved_views jsonb; combined jsonb;
begin
  if p_id is not null and jsonb_typeof(p_workspace) = 'object' and p_workspace->>'schemaVersion' = '2' then
    if auth.uid() is null then raise exception 'Authentication required' using errcode = '42501'; end if;
    select u.revision into current_revision from public.mythos_universes u
      where u.id = p_id and u.owner_id = auth.uid() for update;
    if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
    if p_expected_revision is distinct from current_revision then
      raise exception 'VERSION_CONFLICT' using errcode = '40001';
    end if;
    select coalesce(jsonb_agg(v.data order by v.position), '[]'::jsonb) into preserved_views
      from public.mythos_saved_views v where v.universe_id = p_id;
    if jsonb_array_length(preserved_views) > 0 then
      combined := jsonb_set(p_workspace, '{schemaVersion}', '3'::jsonb, false)
        || jsonb_build_object('savedViews', preserved_views);
      if octet_length(combined::text) > 20000000 then
        raise exception 'Archive including retained saved views exceeds 20 MB' using errcode = '22023';
      end if;
    end if;
  end if;
  return public.mythos_save_universe_v3_internal(p_id, p_expected_revision, p_workspace);
end $$;
revoke all on function public.mythos_save_universe(uuid,bigint,jsonb) from public, anon, authenticated;
grant execute on function public.mythos_save_universe(uuid,bigint,jsonb) to authenticated;
notify pgrst, 'reload schema';

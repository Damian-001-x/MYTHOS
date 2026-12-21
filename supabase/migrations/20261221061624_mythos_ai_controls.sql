-- Global AI policy is server-enforced. The original limits remain hard caps;
-- administrators can lower them without increasing the existing spend exposure.
alter table public.mythos_admin_controls
  add column ai_account_limit integer not null default 10 check (ai_account_limit between 1 and 10),
  add column ai_global_limit integer not null default 100 check (ai_global_limit between 1 and 100),
  add column gemini_enabled boolean not null default true,
  add column openai_enabled boolean not null default true,
  add column anthropic_enabled boolean not null default true,
  add constraint mythos_ai_limits_consistent check (ai_account_limit <= ai_global_limit);

alter table public.mythos_admin_audit drop constraint mythos_admin_audit_action_check;
alter table public.mythos_admin_audit
  add column details jsonb not null default '{}'::jsonb,
  add constraint mythos_admin_audit_action_check check (action in (
    'cleanup_expired_shares', 'pause_ai_requests', 'resume_ai_requests',
    'update_ai_limits', 'enable_ai_provider', 'disable_ai_provider'
  ));

-- Confirmed users may see which vendors are permitted, but never provider keys,
-- other accounts' usage, or administrative records. Configuration is reported
-- separately by the server and does not imply a live provider health check.
create function public.mythos_ai_availability() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  ) then raise exception 'A confirmed account is required' using errcode = '42501'; end if;
  return (select jsonb_build_object(
    'ai_enabled', c.ai_enabled,
    'account_limit', c.ai_account_limit,
    'global_limit', c.ai_global_limit,
    'providers', jsonb_build_object(
      'gemini', c.gemini_enabled, 'openai', c.openai_enabled, 'anthropic', c.anthropic_enabled
    )
  ) from public.mythos_admin_controls c where c.singleton);
end $$;
revoke all on function public.mythos_ai_availability() from public, anon, authenticated;
grant execute on function public.mythos_ai_availability() to authenticated;

-- Take a shared lock on policy before the global and user usage rows. Policy
-- edits take an exclusive lock, so a concurrent claim cannot pass a stale limit
-- or a just-disabled provider. All claims use the same lock order.
create function public.mythos_claim_ai_request_for_provider(p_provider text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid();
  today date := (now() at time zone 'UTC')::date;
  controls public.mythos_admin_controls%rowtype;
  allowed boolean;
  global_count integer;
  user_count integer;
begin
  if actor is null or not exists (
    select 1 from auth.users u where u.id = actor and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  ) then raise exception 'A confirmed account is required' using errcode = '42501'; end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic') then
    raise exception 'Invalid AI provider' using errcode = '22023';
  end if;

  select c.* into controls from public.mythos_admin_controls c where c.singleton for share;
  if not found or not controls.ai_enabled then
    raise exception 'AI requests are paused by the administrator' using errcode = 'P0001';
  end if;
  allowed := case p_provider
    when 'gemini' then controls.gemini_enabled
    when 'openai' then controls.openai_enabled
    when 'anthropic' then controls.anthropic_enabled
    else false end;
  if not allowed then raise exception 'AI provider is paused by the administrator' using errcode = 'P0001'; end if;

  insert into public.mythos_ai_budget as b (usage_day, requests) values (today, 1)
  on conflict (usage_day) do update set requests = b.requests + 1 where b.requests < controls.ai_global_limit
  returning requests into global_count;
  if global_count is null then raise exception 'The daily AI budget has been reached' using errcode = 'P0001'; end if;

  insert into public.mythos_ai_usage as u (usage_day, user_id, requests) values (today, actor, 1)
  on conflict (usage_day, user_id) do update set requests = u.requests + 1 where u.requests < controls.ai_account_limit
  returning requests into user_count;
  if user_count is null then raise exception 'Your daily AI request limit has been reached' using errcode = 'P0001'; end if;

  delete from public.mythos_ai_usage where usage_day < today - 30;
  delete from public.mythos_ai_budget where usage_day < today - 30;
  return jsonb_build_object('remaining', greatest(controls.ai_account_limit - user_count, 0));
end $$;
revoke all on function public.mythos_claim_ai_request_for_provider(text) from public, anon, authenticated;
grant execute on function public.mythos_claim_ai_request_for_provider(text) to authenticated;

-- The previous production endpoint sends only to OpenAI. Keep it subject to
-- the OpenAI switch as well as the new budgets during a rolling deployment.
create or replace function public.mythos_claim_ai_request() returns jsonb
language sql security definer set search_path = '' as $$
  select public.mythos_claim_ai_request_for_provider('openai')
$$;
revoke all on function public.mythos_claim_ai_request() from public, anon, authenticated;
grant execute on function public.mythos_claim_ai_request() to authenticated;

create function public.mythos_admin_set_ai_limits(p_account_limit integer, p_global_limit integer) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare old_controls public.mythos_admin_controls%rowtype;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_account_limit is null or p_global_limit is null or p_account_limit not between 1 and 10
    or p_global_limit not between 1 and 100 or p_account_limit > p_global_limit then
    raise exception 'AI limits must be within the existing caps and the account limit must not exceed the global limit'
      using errcode = '22023';
  end if;
  select c.* into old_controls from public.mythos_admin_controls c where c.singleton for update;
  if not found then raise exception 'AI controls are unavailable' using errcode = '55000'; end if;
  if old_controls.ai_account_limit is distinct from p_account_limit
    or old_controls.ai_global_limit is distinct from p_global_limit then
    update public.mythos_admin_controls set ai_account_limit = p_account_limit,
      ai_global_limit = p_global_limit, changed_at = now() where singleton;
    insert into public.mythos_admin_audit(actor_id, action, affected, details)
      values (auth.uid(), 'update_ai_limits', 1,
        jsonb_build_object('account_limit', p_account_limit, 'global_limit', p_global_limit));
  end if;
  return jsonb_build_object('account_limit', p_account_limit, 'global_limit', p_global_limit);
end $$;
revoke all on function public.mythos_admin_set_ai_limits(integer, integer) from public, anon, authenticated;
grant execute on function public.mythos_admin_set_ai_limits(integer, integer) to authenticated;

create function public.mythos_admin_set_ai_provider(p_provider text, p_enabled boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
declare previous boolean;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic') or p_enabled is null then
    raise exception 'A valid AI provider and state are required' using errcode = '22023';
  end if;
  select case p_provider when 'gemini' then c.gemini_enabled when 'openai' then c.openai_enabled
    when 'anthropic' then c.anthropic_enabled end into previous
    from public.mythos_admin_controls c where c.singleton for update;
  if not found then raise exception 'AI controls are unavailable' using errcode = '55000'; end if;
  if previous is distinct from p_enabled then
    update public.mythos_admin_controls set
      gemini_enabled = case when p_provider = 'gemini' then p_enabled else gemini_enabled end,
      openai_enabled = case when p_provider = 'openai' then p_enabled else openai_enabled end,
      anthropic_enabled = case when p_provider = 'anthropic' then p_enabled else anthropic_enabled end,
      changed_at = now() where singleton;
    insert into public.mythos_admin_audit(actor_id, action, affected, details)
      values (auth.uid(), case when p_enabled then 'enable_ai_provider' else 'disable_ai_provider' end,
        1, jsonb_build_object('provider', p_provider));
  end if;
  return p_enabled;
end $$;
revoke all on function public.mythos_admin_set_ai_provider(text, boolean) from public, anon, authenticated;
grant execute on function public.mythos_admin_set_ai_provider(text, boolean) to authenticated;

-- Keep the existing privacy-limited overview as an internal implementation and
-- enrich it with aggregate usage and the new policy/audit metadata.
alter function public.mythos_admin_overview() rename to mythos_admin_overview_v1_internal;
revoke all on function public.mythos_admin_overview_v1_internal() from public, anon, authenticated;
create function public.mythos_admin_overview() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'UTC')::date;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  return public.mythos_admin_overview_v1_internal() || jsonb_build_object(
    'ai_account_limit', (select c.ai_account_limit from public.mythos_admin_controls c where c.singleton),
    'ai_global_limit', (select c.ai_global_limit from public.mythos_admin_controls c where c.singleton),
    'ai_providers', (select jsonb_build_object('gemini', c.gemini_enabled, 'openai', c.openai_enabled,
      'anthropic', c.anthropic_enabled) from public.mythos_admin_controls c where c.singleton),
    'ai_usage_history', coalesce((select jsonb_agg(jsonb_build_object('day', (today - g.n)::text,
      'requests', coalesce(b.requests, 0)) order by g.n desc)
      from generate_series(0, 6) as g(n) left join public.mythos_ai_budget b on b.usage_day = today - g.n
    ), '[]'::jsonb),
    'recent_actions', coalesce((select jsonb_agg(jsonb_build_object('action', a.action,
      'affected', a.affected, 'created_at', a.created_at, 'details', a.details) order by a.created_at desc)
      from (select action, affected, created_at, details from public.mythos_admin_audit
        order by created_at desc, id desc limit 20) a), '[]'::jsonb)
  );
end $$;
revoke all on function public.mythos_admin_overview() from public, anon, authenticated;
grant execute on function public.mythos_admin_overview() to authenticated;
notify pgrst, 'reload schema';

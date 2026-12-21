-- Provider credentials are write-only to application users. Supabase Vault
-- encrypts their values at rest; only the service-role worker can retrieve one
-- after authenticating the caller and claiming the normal AI quota. The
-- project's Vault extension must be installed before applying this migration.
create table public.mythos_ai_provider_slots (
  provider text primary key check (provider in ('gemini', 'openai', 'anthropic')),
  secret_id uuid,
  model text,
  alternate_model text,
  updated_at timestamptz,
  check ((secret_id is null and model is null and alternate_model is null)
      or (secret_id is not null and model is not null)),
  check (provider = 'gemini' or alternate_model is null)
);
insert into public.mythos_ai_provider_slots(provider) values ('gemini'), ('openai'), ('anthropic');
alter table public.mythos_ai_provider_slots enable row level security;
revoke all on public.mythos_ai_provider_slots from public, anon, authenticated;

alter table public.mythos_admin_audit drop constraint mythos_admin_audit_action_check;
alter table public.mythos_admin_audit add constraint mythos_admin_audit_action_check check (action in (
  'cleanup_expired_shares', 'pause_ai_requests', 'resume_ai_requests',
  'update_ai_limits', 'enable_ai_provider', 'disable_ai_provider',
  'configure_ai_slot', 'remove_ai_slot'
));

-- Confirmed users may see model IDs and whether an in-system credential exists,
-- but never the credential or its Vault ID. This metadata is also used by the
-- server to select the in-system slot rather than an environment fallback.
create function public.mythos_ai_slot_status() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null or not exists (
    select 1 from auth.users u where u.id = auth.uid() and u.email_confirmed_at is not null
      and (u.banned_until is null or u.banned_until <= now())
  ) then raise exception 'A confirmed account is required' using errcode = '42501'; end if;
  return (select jsonb_object_agg(s.provider, jsonb_build_object(
    'has_key', s.secret_id is not null,
    'model', s.model,
    'alternate_model', s.alternate_model,
    'updated_at', s.updated_at
  )) from public.mythos_ai_provider_slots s);
end $$;
revoke all on function public.mythos_ai_slot_status() from public, anon, authenticated;
grant execute on function public.mythos_ai_slot_status() to authenticated;

-- Preserve the existing availability contract for older clients.
alter function public.mythos_ai_availability() rename to mythos_ai_availability_v1_internal;
revoke all on function public.mythos_ai_availability_v1_internal() from public, anon, authenticated;
create function public.mythos_ai_availability() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  return public.mythos_ai_availability_v1_internal()
    || jsonb_build_object('slots', public.mythos_ai_slot_status());
end $$;
revoke all on function public.mythos_ai_availability() from public, anon, authenticated;
grant execute on function public.mythos_ai_availability() to authenticated;

-- An empty key is never interpreted as deletion. NULL keeps the existing key;
-- deletion is a separate, explicit operation. Provider names, model IDs, and
-- key lengths are bounded, and values never appear in return data or audit.
create function public.mythos_admin_save_ai_slot(
  p_provider text, p_api_key text, p_model text, p_alternate_model text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  current_secret uuid;
  next_secret uuid;
  v_primary_model text := btrim(p_model);
  v_alternate_model text := nullif(btrim(p_alternate_model), '');
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic') then
    raise exception 'A valid AI provider is required' using errcode = '22023';
  end if;
  if v_primary_model is null or v_primary_model !~ '^[a-zA-Z0-9._:-]{1,100}$'
    or v_primary_model ~* '^(sk-|AIza)'
    or (p_provider = 'gemini' and v_primary_model !~ '^gemini-[a-zA-Z0-9._-]+$') then
    raise exception 'A valid model ID is required' using errcode = '22023';
  end if;
  if v_alternate_model is not null and (p_provider <> 'gemini'
    or v_alternate_model !~ '^gemini-[a-zA-Z0-9._-]{1,93}$') then
    raise exception 'A valid alternate Gemini model ID is required' using errcode = '22023';
  end if;
  if p_api_key is not null and (octet_length(p_api_key) < 8 or octet_length(p_api_key) > 2048
    or p_api_key !~ '^[!-~]+$') then
    raise exception 'A valid API key is required' using errcode = '22023';
  end if;
  select s.secret_id into current_secret from public.mythos_ai_provider_slots s
    where s.provider = p_provider for update;
  if not found then raise exception 'AI provider slot unavailable' using errcode = '55000'; end if;
  if current_secret is null and p_api_key is null then
    raise exception 'An API key is required for a new slot' using errcode = '22023';
  end if;
  next_secret := current_secret;
  if p_api_key is not null then
    if current_secret is null then
      next_secret := vault.create_secret(p_api_key, null, 'MYTHOS AI provider credential', null);
    else
      perform vault.update_secret(current_secret, p_api_key, null, 'MYTHOS AI provider credential', null);
    end if;
  end if;
  update public.mythos_ai_provider_slots set secret_id = next_secret, model = v_primary_model,
    alternate_model = v_alternate_model, updated_at = now() where provider = p_provider;
  insert into public.mythos_admin_audit(actor_id, action, affected, details)
    values (auth.uid(), 'configure_ai_slot', 1, jsonb_build_object('provider', p_provider));
  return jsonb_build_object('provider', p_provider, 'has_key', true);
end $$;
revoke all on function public.mythos_admin_save_ai_slot(text, text, text, text) from public, anon, authenticated;
grant execute on function public.mythos_admin_save_ai_slot(text, text, text, text) to authenticated;

create function public.mythos_admin_remove_ai_slot(p_provider text) returns boolean
language plpgsql security definer set search_path = '' as $$
declare old_secret uuid;
begin
  if not public.mythos_is_super_admin() then
    raise exception 'Administrator access denied' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('gemini', 'openai', 'anthropic') then
    raise exception 'A valid AI provider is required' using errcode = '22023';
  end if;
  select s.secret_id into old_secret from public.mythos_ai_provider_slots s
    where s.provider = p_provider for update;
  if not found then raise exception 'AI provider slot unavailable' using errcode = '55000'; end if;
  if old_secret is null then return false; end if;
  update public.mythos_ai_provider_slots set secret_id = null, model = null,
    alternate_model = null, updated_at = now() where provider = p_provider;
  delete from vault.secrets where id = old_secret;
  insert into public.mythos_admin_audit(actor_id, action, affected, details)
    values (auth.uid(), 'remove_ai_slot', 1, jsonb_build_object('provider', p_provider));
  return true;
end $$;
revoke all on function public.mythos_admin_remove_ai_slot(text) from public, anon, authenticated;
grant execute on function public.mythos_admin_remove_ai_slot(text) to authenticated;

-- NEVER grant this function to a browser role. Its only caller is the Supabase
-- Edge Function using its server-only service role after user authorization.
create function public.mythos_server_read_ai_slot(p_profile text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  chosen_provider text;
  chosen_model text;
  result jsonb;
begin
  chosen_provider := case p_profile
    when 'gemini-primary' then 'gemini'
    when 'gemini-alternate' then 'gemini'
    when 'openai' then 'openai'
    when 'anthropic' then 'anthropic'
    else null end;
  if chosen_provider is null then return null; end if;
  select case when p_profile = 'gemini-alternate' then s.alternate_model else s.model end
    into chosen_model from public.mythos_ai_provider_slots s where s.provider = chosen_provider;
  if chosen_model is null then return null; end if;
  select jsonb_build_object('provider', chosen_provider, 'model', chosen_model, 'key', v.decrypted_secret)
    into result from public.mythos_ai_provider_slots s
      join vault.decrypted_secrets v on v.id = s.secret_id
    where s.provider = chosen_provider;
  return result;
end $$;
revoke all on function public.mythos_server_read_ai_slot(text) from public, anon, authenticated;
grant execute on function public.mythos_server_read_ai_slot(text) to service_role;
notify pgrst, 'reload schema';

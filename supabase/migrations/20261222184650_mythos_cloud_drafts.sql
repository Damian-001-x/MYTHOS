-- Explicit recovery copies, separate from saved archives. Uploading is always
-- an owner action; there is no background transfer, automatic deletion, or
-- overwrite of an existing draft. Direct table access is denied.
create table public.mythos_cloud_draft_owners (
  owner_id uuid primary key references auth.users(id) on delete cascade
);
create table public.mythos_cloud_drafts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  document jsonb not null check (jsonb_typeof(document) = 'object')
);
create index mythos_cloud_drafts_owner_created on public.mythos_cloud_drafts(owner_id, created_at desc, id desc);
alter table public.mythos_cloud_draft_owners enable row level security;
alter table public.mythos_cloud_drafts enable row level security;
revoke all on public.mythos_cloud_draft_owners, public.mythos_cloud_drafts from public, anon, authenticated;

-- Count JavaScript UTF-16 code units without per-character substring scans of
-- long notes. Supplementary Unicode characters take four UTF-8 bytes and two
-- UTF-16 units. The C collation keeps this code-point range deterministic.
create function public.mythos_draft_utf16_length(value text) returns integer
language sql immutable strict set search_path = '' as $$
  select length(value) + (octet_length(value) - octet_length(
    regexp_replace(value collate "C", U&'[\+010000-\+10FFFF]', '', 'g')
  )) / 4
$$;
revoke all on function public.mythos_draft_utf16_length(text) from public, anon, authenticated;

-- Drafts may be incomplete (including an empty title and detail labels). Reuse
-- the regular snapshot validator after substituting harmless labels for those
-- fields; the original document remains untouched. The payload and all text
-- fields are bounded before it is stored.
create function public.mythos_valid_cloud_draft(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare form jsonb; field jsonb; item jsonb; clean_fields jsonb := '[]'::jsonb; sanitized jsonb;
  whitespace constant text := U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF';
begin
  if jsonb_typeof(doc) is distinct from 'object' or (select count(*) from jsonb_object_keys(doc)) <> 8
    or jsonb_typeof(doc->'version') is distinct from 'number' or doc->>'version' <> '1'
    or jsonb_typeof(doc->'scope') is distinct from 'string' or length(doc->>'scope') not between 1 and 100
    or jsonb_typeof(doc->'entryId') is null or jsonb_typeof(doc->'entryId') not in ('string','null')
    or length(coalesce(doc->>'entryId','')) > 200
    or jsonb_typeof(doc->'baseUpdatedAt') is null or jsonb_typeof(doc->'baseUpdatedAt') not in ('string','null')
    or jsonb_typeof(doc->'savedAt') is distinct from 'string'
    or length(doc->>'savedAt') > 40 or doc->>'savedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$'
    or jsonb_typeof(doc->'tags') is distinct from 'string' or length(doc->>'tags') > 4000
    or jsonb_typeof(doc->'aliases') is distinct from 'string' or length(doc->>'aliases') > 4000
    or jsonb_typeof(doc->'form') is distinct from 'object'
  then return false; end if;
  if jsonb_typeof(doc->'baseUpdatedAt') = 'string' and
    (length(doc->>'baseUpdatedAt') > 40 or doc->>'baseUpdatedAt' !~ '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$')
    then return false; end if;
  perform (doc->>'savedAt')::timestamptz;
  if jsonb_typeof(doc->'baseUpdatedAt') = 'string' then perform (doc->>'baseUpdatedAt')::timestamptz; end if;
  form := doc->'form';
  if (select count(*) from jsonb_object_keys(form)) <> 16
    or jsonb_typeof(form->'title') is distinct from 'string' or length(form->>'title') > 120
    or jsonb_typeof(form->'fields') is distinct from 'array' or jsonb_array_length(form->'fields') > 30
  then return false; end if;
  for field in select value from jsonb_array_elements(form->'fields') loop
    if jsonb_typeof(field) is distinct from 'object' or (select count(*) from jsonb_object_keys(field)) <> 2
      or jsonb_typeof(field->'label') is distinct from 'string' or length(field->>'label') > 60
      or jsonb_typeof(field->'value') is distinct from 'string' or length(field->>'value') > 2000
      or public.mythos_draft_utf16_length(field->>'label') > 60
      or public.mythos_draft_utf16_length(field->>'value') > 2000
    then return false; end if;
    clean_fields := clean_fields || jsonb_build_array(jsonb_build_object('label', 'Detail', 'value', field->'value'));
  end loop;
  sanitized := jsonb_set(jsonb_set(form, '{title}', '"Draft"'::jsonb), '{fields}', clean_fields);
  if not public.mythos_valid_snapshot(sanitized) then return false; end if;
  -- Match the browser's UTF-16 limits, including for non-BMP characters.
  if public.mythos_draft_utf16_length(doc->>'scope') > 100
    or public.mythos_draft_utf16_length(coalesce(doc->>'entryId','')) > 200
    or public.mythos_draft_utf16_length(doc->>'tags') > 4000
    or public.mythos_draft_utf16_length(doc->>'aliases') > 4000
    or public.mythos_draft_utf16_length(form->>'title') > 120
    or public.mythos_draft_utf16_length(btrim(form->>'customType', whitespace)) > 60
    or public.mythos_draft_utf16_length(form->>'summary') > 500
    or public.mythos_draft_utf16_length(form->>'body') > 50000
    or public.mythos_draft_utf16_length(form->>'eventDate') > 120
    or public.mythos_draft_utf16_length(form->>'eventEndDate') > 120
    or public.mythos_draft_utf16_length(form->>'eventCalendar') > 120
    or public.mythos_draft_utf16_length(form->>'eventEra') > 120
    or (jsonb_typeof(form->'eventOrder') = 'number' and
      abs((form->>'eventOrder')::numeric) > 1.7976931348623157e308::numeric)
  then return false; end if;
  for item in select value from jsonb_array_elements(form->'tags') loop
    if public.mythos_draft_utf16_length(item #>> '{}') > 40 then return false; end if;
  end loop;
  for item in select value from jsonb_array_elements(form->'aliases') loop
    if length(btrim(item #>> '{}', whitespace)) = 0
      or public.mythos_draft_utf16_length(btrim(item #>> '{}', whitespace)) > 80 then return false; end if;
  end loop;
  return true;
exception when others then return false;
end $$;
revoke all on function public.mythos_valid_cloud_draft(jsonb) from public, anon, authenticated;

-- Bind every operation to the identity shown by the UI, so a session change
-- during an asynchronous request cannot upload one person's local draft into
-- a different account. A row lock serializes concurrent uploads and quota checks.
create function public.mythos_save_cloud_draft(p_expected_user uuid, p_document jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); saved public.mythos_cloud_drafts%rowtype;
begin
  if not public.mythos_account_access_allowed() or actor is distinct from p_expected_user then
    raise exception 'Account access is suspended, unavailable, or changed' using errcode = '42501';
  end if;
  if p_document is null or octet_length(p_document::text) > 2000000 or not public.mythos_valid_cloud_draft(p_document) then
    raise exception 'Invalid draft or recovery copy exceeds 2 MB' using errcode = '22023';
  end if;
  insert into public.mythos_cloud_draft_owners(owner_id) values (actor) on conflict do nothing;
  perform 1 from public.mythos_cloud_draft_owners where owner_id = actor for update;
  if (select count(*) from public.mythos_cloud_drafts where owner_id = actor) >= 20 then
    raise exception 'Cloud recovery holds at most 20 drafts; delete a copy first' using errcode = '22023';
  end if;
  insert into public.mythos_cloud_drafts(owner_id, document) values (actor, p_document) returning * into saved;
  return jsonb_build_object('id', saved.id, 'created_at', saved.created_at,
    'source_saved_at', saved.document->>'savedAt', 'title', saved.document->'form'->>'title');
end $$;

create function public.mythos_list_cloud_drafts(p_expected_user uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() or auth.uid() is distinct from p_expected_user then
    raise exception 'Account access is suspended, unavailable, or changed' using errcode = '42501';
  end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'created_at', d.created_at,
    'source_saved_at', d.document->>'savedAt', 'title', d.document->'form'->>'title')
    order by d.created_at desc, d.id desc)
    from public.mythos_cloud_drafts d where d.owner_id = auth.uid()), '[]'::jsonb);
end $$;

create function public.mythos_read_cloud_draft(p_expected_user uuid, p_id uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() or auth.uid() is distinct from p_expected_user then
    raise exception 'Account access is suspended, unavailable, or changed' using errcode = '42501';
  end if;
  return (select d.document from public.mythos_cloud_drafts d where d.id = p_id and d.owner_id = auth.uid());
end $$;

create function public.mythos_delete_cloud_draft(p_expected_user uuid, p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.mythos_account_access_allowed() or auth.uid() is distinct from p_expected_user then
    raise exception 'Account access is suspended, unavailable, or changed' using errcode = '42501';
  end if;
  delete from public.mythos_cloud_drafts where id = p_id and owner_id = auth.uid();
  if not found then raise exception 'Draft not found or access denied' using errcode = '42501'; end if;
end $$;

revoke all on function public.mythos_save_cloud_draft(uuid,jsonb), public.mythos_list_cloud_drafts(uuid),
  public.mythos_read_cloud_draft(uuid,uuid), public.mythos_delete_cloud_draft(uuid,uuid)
  from public, anon, authenticated;
grant execute on function public.mythos_save_cloud_draft(uuid,jsonb), public.mythos_list_cloud_drafts(uuid),
  public.mythos_read_cloud_draft(uuid,uuid), public.mythos_delete_cloud_draft(uuid,uuid) to authenticated;
notify pgrst, 'reload schema';

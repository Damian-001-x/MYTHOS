-- Validate untrusted JSON on the server as well as in the browser. A malformed
-- snapshot must never replace a previously valid remote archive.
create function public.mythos_valid_snapshot(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare item jsonb; image_value text;
begin
  if jsonb_typeof(doc) is distinct from 'object'
    or jsonb_typeof(doc->'title') is distinct from 'string' or length(btrim(doc->>'title')) not between 1 and 120
    or jsonb_typeof(doc->'type') is distinct from 'string' or doc->>'type' not in ('Character','World','Faction','Ability','Artifact','Lore','Event','Species','Custom')
    or jsonb_typeof(doc->'customType') is distinct from 'string' or length(doc->>'customType') > 60
    or jsonb_typeof(doc->'summary') is distinct from 'string' or length(doc->>'summary') > 500
    or jsonb_typeof(doc->'body') is distinct from 'string' or length(doc->>'body') > 50000
    or jsonb_typeof(doc->'status') is distinct from 'string' or doc->>'status' not in ('Canon','Draft','Provisional','Disputed','Deprecated','Alternate')
    or jsonb_typeof(doc->'image') is distinct from 'string' or length(doc->>'image') > 1600000
    or jsonb_typeof(doc->'eventDate') is distinct from 'string' or length(doc->>'eventDate') > 120
    or jsonb_typeof(doc->'eventEndDate') is distinct from 'string' or length(doc->>'eventEndDate') > 120
    or jsonb_typeof(doc->'datePrecision') is distinct from 'string' or doc->>'datePrecision' not in ('Unspecified','Exact','Approximate','Range','Unknown')
    or jsonb_typeof(doc->'eventCalendar') is distinct from 'string' or length(doc->>'eventCalendar') > 120
    or jsonb_typeof(doc->'eventEra') is distinct from 'string' or length(doc->>'eventEra') > 120
    or jsonb_typeof(doc->'eventOrder') is null or jsonb_typeof(doc->'eventOrder') not in ('number','null')
    or jsonb_typeof(doc->'tags') is distinct from 'array'
    or jsonb_typeof(doc->'aliases') is distinct from 'array'
    or jsonb_typeof(doc->'fields') is distinct from 'array'
  then return false; end if;
  if jsonb_array_length(doc->'tags') > 20 or jsonb_array_length(doc->'aliases') > 20 or jsonb_array_length(doc->'fields') > 30 then return false; end if;
  image_value := doc->>'image';
  if image_value <> '' and not (
    (image_value ~* '^/images/[a-z0-9_./-]+$' and position('..' in image_value) = 0)
    or image_value ~* '^data:image/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$'
  ) then return false; end if;
  for item in select value from jsonb_array_elements(doc->'tags') loop
    if jsonb_typeof(item) is distinct from 'string' or length(item #>> '{}') > 40 then return false; end if;
  end loop;
  for item in select value from jsonb_array_elements(doc->'aliases') loop
    if jsonb_typeof(item) is distinct from 'string' or length(btrim(item #>> '{}')) not between 1 and 80 then return false; end if;
  end loop;
  for item in select value from jsonb_array_elements(doc->'fields') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'label') is distinct from 'string' or length(btrim(item->>'label')) not between 1 and 60
      or jsonb_typeof(item->'value') is distinct from 'string' or length(item->>'value') > 2000
    then return false; end if;
  end loop;
  return true;
exception when others then return false;
end $$;

create function public.mythos_valid_workspace(doc jsonb) returns boolean
language plpgsql immutable set search_path = '' as $$
declare entry jsonb; item jsonb; member jsonb; checked_time timestamptz;
begin
  if doc is null or octet_length(doc::text) > 20000000
    or jsonb_typeof(doc) is distinct from 'object' or doc->>'schemaVersion' is distinct from '2'
    or jsonb_typeof(doc->'universe') is distinct from 'object'
    or jsonb_typeof(doc->'universe'->'name') is distinct from 'string' or length(btrim(doc->'universe'->>'name')) not between 1 and 120
    or jsonb_typeof(doc->'universe'->'description') is distinct from 'string' or length(doc->'universe'->>'description') > 500
    or jsonb_typeof(doc->'universe'->'isSample') is distinct from 'boolean'
    or jsonb_typeof(doc->'entries') is distinct from 'array'
    or jsonb_typeof(doc->'relationships') is distinct from 'array'
    or jsonb_typeof(doc->'collections') is distinct from 'array'
  then return false; end if;
  if jsonb_array_length(doc->'entries') > 5000 or jsonb_array_length(doc->'relationships') > 20000 or jsonb_array_length(doc->'collections') > 1000 then return false; end if;
  for entry in select value from jsonb_array_elements(doc->'entries') loop
    if not public.mythos_valid_snapshot(entry)
      or jsonb_typeof(entry->'id') is distinct from 'string' or length(entry->>'id') not between 1 and 200
      or jsonb_typeof(entry->'favorite') is distinct from 'boolean'
      or jsonb_typeof(entry->'createdAt') is distinct from 'string'
      or jsonb_typeof(entry->'updatedAt') is distinct from 'string'
      or jsonb_typeof(entry->'archivedAt') is null or jsonb_typeof(entry->'archivedAt') not in ('string','null')
      or jsonb_typeof(entry->'revisions') is distinct from 'array'
    then return false; end if;
    checked_time := (entry->>'createdAt')::timestamptz;
    checked_time := (entry->>'updatedAt')::timestamptz;
    if jsonb_typeof(entry->'archivedAt') = 'string' then checked_time := (entry->>'archivedAt')::timestamptz; end if;
    if jsonb_array_length(entry->'revisions') > 40 then return false; end if;
    for item in select value from jsonb_array_elements(entry->'revisions') loop
      if jsonb_typeof(item) is distinct from 'object'
        or jsonb_typeof(item->'id') is distinct from 'string' or length(item->>'id') not between 1 and 200
        or jsonb_typeof(item->'savedAt') is distinct from 'string'
        or not public.mythos_valid_snapshot(item->'snapshot')
      then return false; end if;
      checked_time := (item->>'savedAt')::timestamptz;
    end loop;
  end loop;
  for item in select value from jsonb_array_elements(doc->'relationships') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'id') is distinct from 'string' or length(item->>'id') not between 1 and 200
      or jsonb_typeof(item->'sourceId') is distinct from 'string' or length(item->>'sourceId') not between 1 and 200
      or jsonb_typeof(item->'targetId') is distinct from 'string' or length(item->>'targetId') not between 1 and 200
      or jsonb_typeof(item->'type') is distinct from 'string' or length(btrim(item->>'type')) not between 1 and 60
    then return false; end if;
  end loop;
  for item in select value from jsonb_array_elements(doc->'collections') loop
    if jsonb_typeof(item) is distinct from 'object'
      or jsonb_typeof(item->'id') is distinct from 'string' or length(item->>'id') not between 1 and 200
      or jsonb_typeof(item->'name') is distinct from 'string' or length(btrim(item->>'name')) not between 1 and 120
      or jsonb_typeof(item->'description') is distinct from 'string' or length(item->>'description') > 500
      or jsonb_typeof(item->'entryIds') is distinct from 'array'
    then return false; end if;
    if jsonb_array_length(item->'entryIds') > 5000 then return false; end if;
    for member in select value from jsonb_array_elements(item->'entryIds') loop
      if jsonb_typeof(member) is distinct from 'string' or length(member #>> '{}') not between 1 and 200 then return false; end if;
    end loop;
  end loop;
  return true;
exception when others then return false;
end $$;

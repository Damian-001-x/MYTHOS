-- Deletion is explicit, owner-only, and guarded against deleting a newer version.
create function public.mythos_delete_universe(p_id uuid, p_expected_revision bigint) returns void
language plpgsql security definer set search_path = '' as $$
declare actor uuid := auth.uid(); current_revision bigint;
begin
  if actor is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  select u.revision into current_revision from public.mythos_universes u
    where u.id = p_id and u.owner_id = actor for update;
  if not found then raise exception 'Universe not found or access denied' using errcode = '42501'; end if;
  if p_expected_revision is distinct from current_revision then raise exception 'VERSION_CONFLICT' using errcode = '40001'; end if;
  delete from public.mythos_universes where id = p_id and owner_id = actor;
end $$;
revoke all on function public.mythos_delete_universe(uuid,bigint) from public, anon, authenticated;
grant execute on function public.mythos_delete_universe(uuid,bigint) to authenticated;

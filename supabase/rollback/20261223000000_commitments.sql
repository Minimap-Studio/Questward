-- Undoes migrations/20261223000000_commitments.sql. Deletes every decision event
-- and every commitment revision. Subquest rows keep their status and roles. B004's
-- release_slot() and complete_subquest come back as they were.

drop trigger quests_release_roles_on_archive on public.quests;
drop trigger subquests_release_roles_after_delete on public.subquests;
drop trigger subquests_secondary_needs_primary on public.subquests;
drop function public.release_roles_on_quest_archive();
drop function public.release_roles_after_delete();
drop function public.check_secondary_has_primary();

drop function public.replace_subquest(uuid, uuid, text, bigint, text);
drop function public.release_subquest(uuid, text, bigint, text);
drop function public.activate_subquest(uuid, text, bigint);
drop function public.get_commitments();

-- B004's version of the slot function and of completion.
create function public.release_slot()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- One lock per user for everything that moves slots.
  perform pg_advisory_xact_lock(hashtextextended('questward:slots:' || v_owner::text, 0));

  if not exists (
       select 1 from public.subquests
       where owner_id = v_owner and status = 'active' and active_role = 'primary')
     and exists (
       select 1 from public.subquests
       where owner_id = v_owner and status = 'active' and active_role = 'secondary')
  then
    update public.subquests
    set active_role = 'primary'
    where owner_id = v_owner and status = 'active' and active_role = 'secondary';
  end if;
end;
$$;

create or replace function public.complete_subquest(
  p_subquest_id uuid,
  p_evidence text,
  p_notes text,
  p_confirm_incomplete boolean,
  p_explanation text,
  p_acknowledged_ids uuid[]
)
returns public.subquests
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_row public.subquests;
  v_pending uuid[];
  v_ordered uuid[];
  v_acknowledged uuid[];
  -- btrim only removes spaces; a line break alone is not an explanation either.
  v_explanation text := regexp_replace(p_explanation, '^\s+|\s+$', '', 'g');
  v_held_slot boolean;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Everything that moves this user's slots takes turns.
  perform pg_advisory_xact_lock(hashtextextended('questward:slots:' || v_owner::text, 0));

  select * into v_row
  from public.subquests s
  where s.id = p_subquest_id and s.owner_id = v_owner
  for update;

  if not found then
    raise exception 'subquest_not_found' using errcode = 'P0002';
  end if;
  if v_row.status = 'completed' then
    return v_row;
  end if;
  if v_row.status not in ('backlog', 'active') then
    raise exception 'subquest_not_completable' using errcode = 'P0409';
  end if;

  v_pending := array(
    select m.id from public.milestones m
    where m.subquest_id = p_subquest_id and m.completed_at is null order by m.id);
  v_ordered := array(
    select m.id from public.milestones m
    where m.subquest_id = p_subquest_id and m.completed_at is null order by m.position);

  if cardinality(v_pending) > 0 then
    if not coalesce(p_confirm_incomplete, false) then
      raise exception 'incomplete_milestones' using errcode = 'P0409';
    end if;

    v_acknowledged := array(
      select distinct x from unnest(coalesce(p_acknowledged_ids, '{}'::uuid[])) x order by x);
    if v_acknowledged is distinct from v_pending then
      raise exception 'pending_changed' using errcode = 'P0409';
    end if;

    if v_explanation is null or v_explanation = '' then
      raise exception 'explanation_required' using errcode = 'P0400';
    end if;

    insert into public.subquest_decisions (owner_id, subquest_id, explanation, pending_milestone_ids)
    values (v_owner, p_subquest_id, v_explanation, v_ordered);
  end if;

  v_held_slot := v_row.active_role is not null;

  update public.subquests
  set status = 'completed',
      active_role = null,
      completed_at = now(),
      completion_evidence = nullif(btrim(p_evidence), ''),
      completion_notes = nullif(btrim(p_notes), '')
  where id = p_subquest_id
  returning * into v_row;

  -- Only a subquest that held a slot frees one.
  if v_held_slot then
    perform public.release_slot();
  end if;

  return v_row;
end;
$$;

revoke all on function public.release_slot() from public, anon;
grant execute on function public.release_slot() to authenticated;

drop function public.commitments_json(uuid);
drop function public.commitment_item(uuid, text);
drop function public.log_decision(uuid, text, uuid, uuid, text, uuid, text);
drop function public.clean_reason(text);
drop function public.promote_secondary(uuid);
drop function public.bump_commitments(uuid);
drop function public.lock_commitments(uuid);

drop table public.decision_events;
drop table public.commitment_state;

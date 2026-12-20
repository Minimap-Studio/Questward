-- One primary and one secondary project per user, enforced by the database (B005).
--
-- B002 already defines subquests.active_role, the check that ties a role to the
-- `active` status, and a unique index on (owner_id, active_role) for active rows,
-- which is per user and not per quest. B004 already took every direct write on
-- subquests away from clients, so `status` and `active_role` change only through
-- functions. B002 and B004 never allowed an active row without a role (the check
-- forbids it), so no existing row has to be moved to `paused`.
--
-- This migration adds:
--   * commitment_state: one row per user with a revision, locked first by every
--     function that changes a role, so concurrent requests take turns
--   * decision_events: an append-only log of activations, releases and replacements,
--     written in the same transaction as the change. Separate from
--     subquest_decisions (B004), which holds one explanation per completed subquest
--   * activate_subquest, release_subquest, replace_subquest, get_commitments
--   * a deferred constraint trigger: a commit cannot leave a secondary with no primary
--   * triggers that release roles, and promote a secondary, when a quest is archived
--     or when subquests are deleted (a quest, a user or a subquest)
--   * complete_subquest now takes the same lock, bumps the revision and logs an event
--     when it frees a slot; release_slot() becomes the internal promote_secondary(uuid)
--
-- Errors carry fixed messages and these SQLSTATEs:
--   QW404 not found (missing or not the caller's), QW001 capacity (role taken),
--   QW002 stale revision, QW003 invalid state, QW400 invalid input.
--
-- Rollback: supabase/rollback/20261223000000_commitments.sql

create table public.commitment_state (
  owner_id uuid primary key references auth.users (id) on delete cascade,
  revision bigint not null default 0 check (revision >= 0),
  updated_at timestamptz not null default now()
);

create table public.decision_events (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  type text not null
    check (type in ('activated', 'paused', 'completed', 'archived', 'replaced')),
  -- No foreign keys on the subquest ids: the log outlives a deleted subquest.
  subquest_id uuid not null,
  other_subquest_id uuid,
  role text check (role in ('primary', 'secondary')),
  promoted_subquest_id uuid,
  reason text check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);

create index decision_events_owner_id_created_at_idx
  on public.decision_events (owner_id, created_at);

-- Clients may read their own rows and nothing else.
alter table public.commitment_state enable row level security;
alter table public.decision_events enable row level security;
revoke all on table public.commitment_state from anon, authenticated;
revoke all on table public.decision_events from anon, authenticated;
grant select on table public.commitment_state to authenticated;
grant select on table public.decision_events to authenticated;
create policy commitment_state_select_own on public.commitment_state
  for select to authenticated using (owner_id = (select auth.uid()));
create policy decision_events_select_own on public.decision_events
  for select to authenticated using (owner_id = (select auth.uid()));

-- Internal helpers. Nothing a client can call: they take an owner id, which only
-- the functions below pass in, and always from auth.uid().

-- Takes the user's lock and returns the current revision. Everything that moves a
-- role calls this first, so two requests for the same user never interleave.
create function public.lock_commitments(p_owner uuid)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_revision bigint;
begin
  insert into public.commitment_state (owner_id) values (p_owner)
  on conflict (owner_id) do nothing;

  select revision into v_revision
  from public.commitment_state
  where owner_id = p_owner
  for update;

  return v_revision;
end;
$$;

create function public.bump_commitments(p_owner uuid)
returns bigint
language sql
security definer
set search_path = ''
as $$
  update public.commitment_state
  set revision = revision + 1, updated_at = now()
  where owner_id = p_owner
  returning revision;
$$;

-- With no active primary and an active secondary, the secondary becomes primary.
-- Returns the promoted id, or null. Empty slots are never filled any other way.
create function public.promote_secondary(p_owner uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
begin
  if exists (
    select 1 from public.subquests
    where owner_id = p_owner and status = 'active' and active_role = 'primary'
  ) then
    return null;
  end if;

  update public.subquests
  set active_role = 'primary'
  where owner_id = p_owner and status = 'active' and active_role = 'secondary'
  returning id into v_id;

  return v_id;
end;
$$;

create function public.commitment_item(p_owner uuid, p_role text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'id', s.id,
    'title', s.title,
    'questId', s.quest_id,
    'questTitle', q.title,
    'stageId', s.stage_id,
    'role', s.active_role
  )
  from public.subquests s
  join public.quests q on q.id = s.quest_id and q.owner_id = s.owner_id
  where s.owner_id = p_owner and s.status = 'active' and s.active_role = p_role;
$$;

create function public.commitments_json(p_owner uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'revision', coalesce(
      (select c.revision from public.commitment_state c where c.owner_id = p_owner), 0),
    'primary', public.commitment_item(p_owner, 'primary'),
    'secondary', public.commitment_item(p_owner, 'secondary')
  );
$$;

create function public.log_decision(
  p_owner uuid,
  p_type text,
  p_subquest_id uuid,
  p_other_subquest_id uuid,
  p_role text,
  p_promoted_subquest_id uuid,
  p_reason text
)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.decision_events
    (owner_id, type, subquest_id, other_subquest_id, role, promoted_subquest_id, reason)
  values
    (p_owner, p_type, p_subquest_id, p_other_subquest_id, p_role, p_promoted_subquest_id, p_reason);
$$;

-- A reason is optional free text; blank means none.
create function public.clean_reason(p_reason text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_reason text := nullif(regexp_replace(p_reason, '^\s+|\s+$', '', 'g'), '');
begin
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  return v_reason;
end;
$$;

-- The caller's commitments and the revision to send with the next change.
create function public.get_commitments()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  return public.commitments_json(v_owner);
end;
$$;

-- Activates a backlog or paused subquest into a free role. The first active
-- project must be primary; a secondary needs a primary.
create function public.activate_subquest(
  p_subquest_id uuid,
  p_role text,
  p_revision bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_revision bigint;
  v_row public.subquests;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_subquest_id is null
     or p_role is null or p_role not in ('primary', 'secondary')
     or p_revision is null or p_revision < 0 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  v_revision := public.lock_commitments(v_owner);

  select * into v_row
  from public.subquests s
  where s.id = p_subquest_id and s.owner_id = v_owner
  for update;

  if not found then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;
  if v_revision <> p_revision then
    raise exception 'stale_revision' using errcode = 'QW002';
  end if;
  if v_row.status not in ('backlog', 'paused') then
    raise exception 'invalid_state' using errcode = 'QW003';
  end if;

  if p_role = 'secondary' and not exists (
       select 1 from public.subquests
       where owner_id = v_owner and status = 'active' and active_role = 'primary') then
    raise exception 'primary_required' using errcode = 'QW003';
  end if;
  if exists (
       select 1 from public.subquests
       where owner_id = v_owner and status = 'active' and active_role = p_role) then
    raise exception 'capacity_full' using errcode = 'QW001';
  end if;

  update public.subquests
  set status = 'active', active_role = p_role
  where id = p_subquest_id;

  perform public.log_decision(v_owner, 'activated', p_subquest_id, null, p_role, null, null);
  perform public.bump_commitments(v_owner);

  return public.commitments_json(v_owner);
end;
$$;

-- Releases an active subquest to paused, completed or archived. A remaining
-- secondary becomes primary when the primary is released.
create function public.release_subquest(
  p_subquest_id uuid,
  p_to text,
  p_revision bigint,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_revision bigint;
  v_row public.subquests;
  v_reason text;
  v_promoted uuid;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_subquest_id is null
     or p_to is null or p_to not in ('paused', 'completed', 'archived')
     or p_revision is null or p_revision < 0 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  v_reason := public.clean_reason(p_reason);

  v_revision := public.lock_commitments(v_owner);

  select * into v_row
  from public.subquests s
  where s.id = p_subquest_id and s.owner_id = v_owner
  for update;

  if not found then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;
  if v_revision <> p_revision then
    raise exception 'stale_revision' using errcode = 'QW002';
  end if;
  if v_row.status <> 'active' then
    raise exception 'invalid_state' using errcode = 'QW003';
  end if;
  -- Pending milestones need B004's explicit confirmation and explanation, which
  -- only complete_subquest takes.
  if p_to = 'completed' and exists (
       select 1 from public.milestones m
       where m.subquest_id = p_subquest_id and m.completed_at is null) then
    raise exception 'incomplete_milestones' using errcode = 'QW003';
  end if;

  update public.subquests
  set status = p_to,
      active_role = null,
      completed_at = case when p_to = 'completed' then now() end
  where id = p_subquest_id;

  v_promoted := public.promote_secondary(v_owner);

  perform public.log_decision(
    v_owner, p_to, p_subquest_id, null, v_row.active_role, v_promoted, v_reason);
  perform public.bump_commitments(v_owner);

  return public.commitments_json(v_owner);
end;
$$;

-- Replaces an active subquest with a backlog or paused one in a role. The outgoing
-- one becomes paused. The other active project, if any, takes the other role, and
-- with nothing else active the incoming one must be primary.
create function public.replace_subquest(
  p_outgoing_id uuid,
  p_incoming_id uuid,
  p_role text,
  p_revision bigint,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_revision bigint;
  v_outgoing public.subquests;
  v_incoming public.subquests;
  v_other public.subquests;
  v_other_role text;
  v_reason text;
  v_promoted uuid;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_outgoing_id is null or p_incoming_id is null or p_outgoing_id = p_incoming_id
     or p_role is null or p_role not in ('primary', 'secondary')
     or p_revision is null or p_revision < 0 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  v_reason := public.clean_reason(p_reason);

  v_revision := public.lock_commitments(v_owner);

  select * into v_outgoing
  from public.subquests s where s.id = p_outgoing_id and s.owner_id = v_owner for update;
  if not found then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;
  select * into v_incoming
  from public.subquests s where s.id = p_incoming_id and s.owner_id = v_owner for update;
  if not found then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;

  if v_revision <> p_revision then
    raise exception 'stale_revision' using errcode = 'QW002';
  end if;
  if v_outgoing.status <> 'active' or v_incoming.status not in ('backlog', 'paused') then
    raise exception 'invalid_state' using errcode = 'QW003';
  end if;

  select * into v_other
  from public.subquests s
  where s.owner_id = v_owner and s.status = 'active' and s.id <> p_outgoing_id;

  if not found and p_role <> 'primary' then
    raise exception 'primary_required' using errcode = 'QW003';
  end if;

  -- Clear the outgoing role first so the unique index is never tripped.
  update public.subquests
  set status = 'paused', active_role = null
  where id = p_outgoing_id;

  if v_other.id is not null then
    v_other_role := case p_role when 'primary' then 'secondary' else 'primary' end;
    if v_other.active_role <> v_other_role then
      update public.subquests set active_role = v_other_role where id = v_other.id;
      if v_other_role = 'primary' then
        v_promoted := v_other.id;
      end if;
    end if;
  end if;

  update public.subquests
  set status = 'active', active_role = p_role
  where id = p_incoming_id;

  perform public.log_decision(
    v_owner, 'replaced', p_incoming_id, p_outgoing_id, p_role, v_promoted, v_reason);
  perform public.bump_commitments(v_owner);

  return public.commitments_json(v_owner);
end;
$$;

-- B004's completion, now one of the functions that move roles. It takes the same
-- lock as the others; when the completed subquest held a role it also promotes a
-- secondary, logs the event and bumps the revision, so a stale tab is refused.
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
  v_held_role text;
  v_promoted uuid;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Everything that moves this user's roles takes turns.
  perform public.lock_commitments(v_owner);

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

  v_held_role := v_row.active_role;

  update public.subquests
  set status = 'completed',
      active_role = null,
      completed_at = now(),
      completion_evidence = nullif(btrim(p_evidence), ''),
      completion_notes = nullif(btrim(p_notes), '')
  where id = p_subquest_id
  returning * into v_row;

  -- Only a subquest that held a role frees one.
  if v_held_role is not null then
    v_promoted := public.promote_secondary(v_owner);
    perform public.log_decision(
      v_owner, 'completed', p_subquest_id, null, v_held_role, v_promoted, null);
    perform public.bump_commitments(v_owner);
  end if;

  return v_row;
end;
$$;

drop function public.release_slot();

-- A commit cannot leave a secondary without a primary, whatever wrote the rows.
create function public.check_secondary_has_primary()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  if tg_op = 'DELETE' then
    v_owner := old.owner_id;
  else
    v_owner := new.owner_id;
  end if;

  if exists (
       select 1 from public.subquests
       where owner_id = v_owner and active_role = 'secondary')
     and not exists (
       select 1 from public.subquests
       where owner_id = v_owner and active_role = 'primary') then
    raise exception 'secondary_without_primary' using errcode = 'QW003';
  end if;
  return null;
end;
$$;

create constraint trigger subquests_secondary_needs_primary
  after insert or update of status, active_role or delete on public.subquests
  deferrable initially deferred
  for each row execute function public.check_secondary_has_primary();

-- Deleting subquests, directly or with their quest or user, releases their roles
-- and promotes a remaining secondary in the same transaction.
create function public.release_roles_after_delete()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid;
begin
  for v_owner in select distinct owner_id from old_rows where active_role is not null
  loop
    -- Deleting the user cascades here too, and there is nothing left to keep.
    if exists (select 1 from auth.users where id = v_owner) then
      perform public.lock_commitments(v_owner);
      perform public.promote_secondary(v_owner);
      perform public.bump_commitments(v_owner);
    end if;
  end loop;
  return null;
end;
$$;

create trigger subquests_release_roles_after_delete
  after delete on public.subquests
  referencing old table as old_rows
  for each statement execute function public.release_roles_after_delete();

-- Archiving a quest, by any path, pauses its active subquests and promotes a
-- remaining secondary from another quest.
create function public.release_roles_on_quest_archive()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_primary uuid;
  v_secondary uuid;
  v_promoted uuid;
begin
  perform public.lock_commitments(new.owner_id);

  select id into v_primary from public.subquests
  where quest_id = new.id and owner_id = new.owner_id and status = 'active' and active_role = 'primary';
  select id into v_secondary from public.subquests
  where quest_id = new.id and owner_id = new.owner_id and status = 'active' and active_role = 'secondary';

  if v_primary is null and v_secondary is null then
    return null;
  end if;

  update public.subquests
  set status = 'paused', active_role = null
  where quest_id = new.id and owner_id = new.owner_id and status = 'active';

  v_promoted := public.promote_secondary(new.owner_id);

  if v_primary is not null then
    perform public.log_decision(new.owner_id, 'paused', v_primary, null, 'primary', v_promoted, null);
  end if;
  if v_secondary is not null then
    perform public.log_decision(new.owner_id, 'paused', v_secondary, null, 'secondary', null, null);
  end if;
  perform public.bump_commitments(new.owner_id);
  return null;
end;
$$;

create trigger quests_release_roles_on_archive
  after update of status on public.quests
  for each row
  when (new.status = 'archived' and old.status is distinct from 'archived')
  execute function public.release_roles_on_quest_archive();

-- Only signed-in users may call the public functions; helpers and trigger
-- functions are not callable through the API at all.
revoke all on function public.lock_commitments(uuid) from public, anon, authenticated;
revoke all on function public.bump_commitments(uuid) from public, anon, authenticated;
revoke all on function public.promote_secondary(uuid) from public, anon, authenticated;
revoke all on function public.commitment_item(uuid, text) from public, anon, authenticated;
revoke all on function public.commitments_json(uuid) from public, anon, authenticated;
revoke all on function public.log_decision(uuid, text, uuid, uuid, text, uuid, text)
  from public, anon, authenticated;
revoke all on function public.clean_reason(text) from public, anon, authenticated;
revoke all on function public.check_secondary_has_primary() from public, anon, authenticated;
revoke all on function public.release_roles_after_delete() from public, anon, authenticated;
revoke all on function public.release_roles_on_quest_archive() from public, anon, authenticated;

revoke all on function public.get_commitments() from public, anon;
revoke all on function public.activate_subquest(uuid, text, bigint) from public, anon;
revoke all on function public.release_subquest(uuid, text, bigint, text) from public, anon;
revoke all on function public.replace_subquest(uuid, uuid, text, bigint, text) from public, anon;
grant execute on function public.get_commitments() to authenticated;
grant execute on function public.activate_subquest(uuid, text, bigint) to authenticated;
grant execute on function public.release_subquest(uuid, text, bigint, text) to authenticated;
grant execute on function public.replace_subquest(uuid, uuid, text, bigint, text) to authenticated;

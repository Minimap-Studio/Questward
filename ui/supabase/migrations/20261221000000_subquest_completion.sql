-- Subquests with milestones, and explicit completion (B004).
--   * subquests gain completion fields; milestones gain evidence and notes
--   * subquest_decisions records why a subquest was completed with milestones
--     still pending
--   * create_subquest, add_milestone, complete_milestone, complete_subquest and
--     release_slot run each change as one transaction, as the signed-in user
-- B002 already defines the subquest and milestone tables, the active roles and
-- the one-primary-one-secondary index, so they are extended here, not repeated.
-- A milestone is pending until completed_at is set; the row is its completion
-- record.
-- Clients may only read subquests, milestones and decisions. Every write goes
-- through the functions below, which are security definer and filter on
-- auth.uid(), so status, slot, completion fields and positions cannot be set
-- directly through the API.
-- Pre-existing rows: this migration assumes no duplicate milestone positions and
-- no completed subquest without completed_at (B002 databases are expected to be
-- empty of such rows; renumber or backfill first if not).
-- Rollback: supabase/rollback/20261221000000_subquest_completion.sql

alter table public.subquests
  add column completed_at timestamptz,
  add column completion_evidence text
    constraint subquests_completion_evidence_check
      check (char_length(completion_evidence) <= 2000),
  add column completion_notes text
    constraint subquests_completion_notes_check
      check (char_length(completion_notes) <= 2000),
  -- Completed exactly when there is a completion time. A completed subquest
  -- holds no active role (B002's check already ties the role to `active`).
  add constraint subquests_completed_at_status_check
    check ((status = 'completed') = (completed_at is not null));

alter table public.milestones
  add column evidence text
    constraint milestones_evidence_check check (char_length(evidence) <= 2000),
  add column notes text
    constraint milestones_notes_check check (char_length(notes) <= 2000),
  add constraint milestones_subquest_id_position_key unique (subquest_id, position);

-- Why a subquest was completed with pending milestones. One per subquest, never
-- changed: clients may read and add their own, not update or delete.
create table public.subquest_decisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subquest_id uuid not null,
  explanation text not null check (
    char_length(btrim(explanation)) > 0 and char_length(explanation) <= 2000
  ),
  pending_milestone_ids uuid[] not null,
  created_at timestamptz not null default now(),
  constraint subquest_decisions_subquest_id_key unique (subquest_id),
  constraint subquest_decisions_subquest_fkey
    foreign key (subquest_id, owner_id)
    references public.subquests (id, owner_id) on delete cascade
);

create index subquest_decisions_owner_id_idx on public.subquest_decisions (owner_id);

alter table public.subquest_decisions enable row level security;
revoke all on table public.subquest_decisions from anon, authenticated;
grant select on table public.subquest_decisions to authenticated;
create policy subquest_decisions_select_own on public.subquest_decisions
  for select to authenticated using (owner_id = (select auth.uid()));

-- Read-only for clients: drop B002's direct write grants and policies.
revoke insert, update, delete on table public.subquests from authenticated;
revoke insert, update, delete on table public.milestones from authenticated;
drop policy subquests_insert_own on public.subquests;
drop policy subquests_update_own on public.subquests;
drop policy subquests_delete_own on public.subquests;
drop policy milestones_insert_own on public.milestones;
drop policy milestones_update_own on public.milestones;
drop policy milestones_delete_own on public.milestones;

-- The functions raise fixed messages that the API maps to a status, and these
-- SQLSTATEs: P0002 not found (404), P0409 conflict (409), P0400 invalid (400).
--   subquest_not_found, milestone_not_found, stage_not_found
--   subquest_completed, subquest_not_completable, stage_archived,
--   incomplete_milestones, pending_changed
--   invalid_payload, explanation_required

-- Frees the caller's slot for the next subquest: with no active primary and an
-- active secondary, the secondary becomes the primary. The user is always
-- auth.uid(), never an argument, so a client cannot promote someone else's.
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

-- A backlog subquest in a stage, with its milestones in the order given. The
-- quest comes from the stage, so the two cannot disagree.
create function public.create_subquest(
  p_stage_id uuid,
  p_title text,
  p_outcome text,
  p_effort text,
  p_deadline date,
  p_importance text,
  p_milestones jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_quest_id uuid;
  v_archived timestamptz;
  v_id uuid;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_milestones is null
     or jsonb_typeof(p_milestones) <> 'array'
     or jsonb_array_length(p_milestones) not between 1 and 20
     or exists (
       select 1 from jsonb_array_elements(p_milestones) m
       where jsonb_typeof(m) <> 'object'
          or jsonb_typeof(m -> 'title') is distinct from 'string'
          or jsonb_typeof(m -> 'outcomeStatement') is distinct from 'string')
  then
    raise exception 'invalid_payload' using errcode = 'P0400';
  end if;
  if nullif(btrim(p_effort), '') is not null and btrim(p_effort) not in ('small', 'medium', 'large') then
    raise exception 'invalid_payload' using errcode = 'P0400';
  end if;

  -- Shared lock: the stage cannot be archived while this commits.
  select s.quest_id, s.archived_at into v_quest_id, v_archived
  from public.quest_stages s
  where s.id = p_stage_id and s.owner_id = v_owner
  for share;

  if not found then
    raise exception 'stage_not_found' using errcode = 'P0002';
  end if;
  if v_archived is not null then
    raise exception 'stage_archived' using errcode = 'P0409';
  end if;

  insert into public.subquests
    (owner_id, quest_id, stage_id, title, outcome, effort, deadline, importance)
  values (
    v_owner, v_quest_id, p_stage_id, btrim(p_title), btrim(p_outcome),
    nullif(btrim(p_effort), ''), p_deadline, p_importance
  )
  returning id into v_id;

  insert into public.milestones (owner_id, subquest_id, title, outcome, position)
  select v_owner, v_id, btrim(m ->> 'title'), btrim(m ->> 'outcomeStatement'), (o - 1)::integer
  from jsonb_array_elements(p_milestones) with ordinality as t(m, o);

  return v_id;
end;
$$;

-- Appends a milestone to a subquest that is not completed.
create function public.add_milestone(p_subquest_id uuid, p_title text, p_outcome text)
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_status text;
  v_row public.milestones;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select s.status into v_status
  from public.subquests s
  where s.id = p_subquest_id and s.owner_id = v_owner
  for update;

  if not found then
    raise exception 'subquest_not_found' using errcode = 'P0002';
  end if;
  if v_status = 'completed' then
    raise exception 'subquest_completed' using errcode = 'P0409';
  end if;

  insert into public.milestones (owner_id, subquest_id, title, outcome, position)
  values (
    v_owner, p_subquest_id, btrim(p_title), btrim(p_outcome),
    (select coalesce(max(position) + 1, 0) from public.milestones where subquest_id = p_subquest_id)
  )
  returning * into v_row;

  return v_row;
end;
$$;

-- Completes one milestone. Doing it again returns the first completion as it
-- was: same time, evidence and notes.
create function public.complete_milestone(p_milestone_id uuid, p_evidence text, p_notes text)
returns public.milestones
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_subquest_id uuid;
  v_status text;
  v_row public.milestones;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select m.subquest_id into v_subquest_id
  from public.milestones m
  where m.id = p_milestone_id and m.owner_id = v_owner;

  if not found then
    raise exception 'milestone_not_found' using errcode = 'P0002';
  end if;

  -- Same order as complete_subquest: the subquest, then its milestones. A
  -- shared lock lets milestones of one subquest complete side by side while
  -- keeping complete_subquest out.
  select s.status into v_status
  from public.subquests s
  where s.id = v_subquest_id and s.owner_id = v_owner
  for share;

  select * into v_row
  from public.milestones m
  where m.id = p_milestone_id and m.owner_id = v_owner
  for update;

  if not found then
    raise exception 'milestone_not_found' using errcode = 'P0002';
  end if;
  if v_row.completed_at is not null then
    return v_row;
  end if;
  if v_status = 'completed' then
    raise exception 'subquest_completed' using errcode = 'P0409';
  end if;

  update public.milestones
  set completed_at = now(),
      evidence = nullif(btrim(p_evidence), ''),
      notes = nullif(btrim(p_notes), '')
  where id = p_milestone_id
  returning * into v_row;

  return v_row;
end;
$$;

-- Completes a backlog or active subquest. Pending milestones need an explicit
-- confirmation naming exactly those milestones and an explanation, which is
-- stored as a decision; they stay pending. Completing the active primary frees
-- its slot and promotes the secondary in the same transaction. Completing it
-- again returns the stored result and changes nothing.
create function public.complete_subquest(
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

-- Supabase grants new functions to the API roles by default; only signed-in
-- users may call these.
revoke all on function public.release_slot() from public, anon;
revoke all on function public.create_subquest(uuid, text, text, text, date, text, jsonb) from public, anon;
revoke all on function public.add_milestone(uuid, text, text) from public, anon;
revoke all on function public.complete_milestone(uuid, text, text) from public, anon;
revoke all on function public.complete_subquest(uuid, text, text, boolean, text, uuid[]) from public, anon;
grant execute on function public.release_slot() to authenticated;
grant execute on function public.create_subquest(uuid, text, text, text, date, text, jsonb) to authenticated;
grant execute on function public.add_milestone(uuid, text, text) to authenticated;
grant execute on function public.complete_milestone(uuid, text, text) to authenticated;
grant execute on function public.complete_subquest(uuid, text, text, boolean, text, uuid[]) to authenticated;

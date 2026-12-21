-- Supporting routines and practice records (B010).
--
-- A routine is a repeatable practice that supports one project of a cycle. It hangs
-- on a cycle commitment (B006), so it belongs to the cycle it was created on. When a
-- cycle is replaced its routines stay with it, unchanged and readable; nothing is
-- copied to the new cycle.
--
--   * routines: name, cue, weekdays (ISO 1 = Monday to 7 = Sunday), minutes per
--     session, a short minimum version, an optional local start time with its time
--     zone (both or neither), status `active` or `paused`. weekly_minutes is
--     generated: weekdays x session minutes. Read-only for clients.
--   * routine_revisions: numbered, append-only record of every create, change,
--     pause and resume, with the plan as it was then. Read-only for clients.
--   * journal_entries gets four nullable columns for a practice capture:
--     routine_id, cycle_id, practice_kind (`full` or `minimum`) and actual_minutes.
--     They are all set together on a `practice` entry, or all null. Clients cannot
--     insert them directly; only record_practice does.
--
-- Time: a routine's planned minutes are part of its project's allocation, never added
-- to it. The cycle keeps the "of which routine minutes" it was started with; if the
-- active routines plan more than that, the screens warn. Nothing is refused for it.
--
-- Functions (security definer; owner from auth.uid() only; execute for authenticated
-- only). Errors have fixed messages and these SQLSTATEs:
--   QW400 invalid input   QW404 not found (missing or not the caller's)
--   QW002 stale revision  QW003 invalid state (the cycle was replaced, the routine
--   is paused, or its project is gone)
--
-- Rollback: supabase/rollback/20261226000000_routines.sql

-- The commitment must be addressable by owner and by cycle, so a routine cannot
-- point at another user's commitment or at one of another cycle.
alter table public.cycle_commitments
  add constraint cycle_commitments_id_owner_id_key unique (id, owner_id),
  add constraint cycle_commitments_id_cycle_id_key unique (id, cycle_id);

-- Weekdays: 1 to 7, ascending, no repeats, at least one.
create function public.routine_weekdays_ok(w smallint[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select w is not null
    and array_ndims(w) = 1
    and array_lower(w, 1) = 1
    and cardinality(w) between 1 and 7
    and not exists (
      select 1 from generate_series(1, cardinality(w)) as i
      where w[i] is null or w[i] not between 1 and 7 or (i > 1 and w[i] <= w[i - 1])
    );
$$;

create table public.routines (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cycle_id uuid not null,
  commitment_id uuid not null,
  name text not null check (char_length(btrim(name)) > 0 and char_length(name) <= 120),
  cue text not null check (char_length(btrim(cue)) > 0 and char_length(cue) <= 300),
  weekdays smallint[] not null check (public.routine_weekdays_ok(weekdays)),
  session_minutes integer not null check (session_minutes between 1 and 1440),
  minimum_version text not null check (
    char_length(btrim(minimum_version)) > 0 and char_length(minimum_version) <= 300
  ),
  start_time time,
  timezone text check (char_length(timezone) between 1 and 64),
  status text not null default 'active' check (status in ('active', 'paused')),
  weekly_minutes integer generated always as (cardinality(weekdays) * session_minutes) stored not null,
  revision integer not null default 1 check (revision >= 1),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint routines_start_time_with_timezone check ((start_time is null) = (timezone is null)),
  constraint routines_id_owner_id_key unique (id, owner_id),
  constraint routines_id_cycle_id_key unique (id, cycle_id),
  constraint routines_commitment_owner_fkey
    foreign key (commitment_id, owner_id)
    references public.cycle_commitments (id, owner_id) on delete cascade,
  constraint routines_commitment_cycle_fkey
    foreign key (commitment_id, cycle_id)
    references public.cycle_commitments (id, cycle_id) on delete cascade
);

create index routines_owner_id_idx on public.routines (owner_id);
create index routines_commitment_id_owner_id_idx on public.routines (commitment_id, owner_id);
create index routines_commitment_id_cycle_id_idx on public.routines (commitment_id, cycle_id);

create table public.routine_revisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  routine_id uuid not null,
  revision_no integer not null check (revision_no >= 1),
  kind text not null check (kind in ('created', 'changed', 'paused', 'resumed')),
  plan jsonb not null,
  created_at timestamptz not null default now(),
  constraint routine_revisions_routine_revision_key unique (routine_id, revision_no),
  constraint routine_revisions_routine_fkey
    foreign key (routine_id, owner_id)
    references public.routines (id, owner_id) on delete cascade
);

create index routine_revisions_owner_id_idx on public.routine_revisions (owner_id);

-- Clients read their own rows and nothing else.
alter table public.routines enable row level security;
alter table public.routine_revisions enable row level security;
revoke all on table public.routines from anon, authenticated;
revoke all on table public.routine_revisions from anon, authenticated;
grant select on table public.routines to authenticated;
grant select on table public.routine_revisions to authenticated;
create policy routines_select_own on public.routines
  for select to authenticated using (owner_id = (select auth.uid()));
create policy routine_revisions_select_own on public.routine_revisions
  for select to authenticated using (owner_id = (select auth.uid()));

-- Practice columns on the journal ---------------------------------------------

alter table public.journal_entries
  add column routine_id uuid,
  add column cycle_id uuid,
  add column practice_kind text check (practice_kind in ('full', 'minimum')),
  add column actual_minutes integer check (actual_minutes between 1 and 1440);

alter table public.journal_entries
  add constraint journal_entries_practice_shape check (
    (routine_id is null and cycle_id is null and practice_kind is null and actual_minutes is null)
    or (
      routine_id is not null and cycle_id is not null and practice_kind is not null
      and entry_type = 'practice'
    )
  ),
  -- NO ACTION, like the other journal links: a routine with practice cannot be deleted.
  add constraint journal_entries_routine_fkey
    foreign key (routine_id, owner_id) references public.routines (id, owner_id),
  add constraint journal_entries_routine_cycle_fkey
    foreign key (routine_id, cycle_id) references public.routines (id, cycle_id);

create index journal_entries_routine_id_owner_id_idx
  on public.journal_entries (routine_id, owner_id);
create index journal_entries_routine_id_cycle_id_idx
  on public.journal_entries (routine_id, cycle_id);

-- A client may still add its own entries, but not routine practice: that goes
-- through record_practice, which takes the links from the routine itself.
drop policy journal_entries_insert_own on public.journal_entries;
create policy journal_entries_insert_own on public.journal_entries for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and origin = 'manual'
    and entry_type not in ('decision', 'review')
    and routine_id is null
    and cycle_id is null
    and practice_kind is null
    and actual_minutes is null
  );

-- Reads ----------------------------------------------------------------------

-- One routine as the API shows it.
create function public.routine_json(r public.routines)
returns jsonb
language sql
immutable
set search_path = ''
as $$
  select jsonb_build_object(
    'id', r.id,
    'cycleId', r.cycle_id,
    'commitmentId', r.commitment_id,
    'name', r.name,
    'cue', r.cue,
    'weekdays', to_jsonb(r.weekdays),
    'sessionMinutes', r.session_minutes,
    'minimumVersion', r.minimum_version,
    'startTime', to_char(r.start_time, 'HH24:MI'),
    'timezone', r.timezone,
    'status', r.status,
    'weeklyMinutes', r.weekly_minutes,
    'revision', r.revision,
    'createdAt', r.created_at,
    'updatedAt', r.updated_at
  );
$$;

-- The routines of the current cycle (or of the caller's cycle `p_cycle_id`, which
-- may be a replaced one), by commitment. `plannedMinutes` sums the active routines;
-- `overBudget` only says that it is more than the cycle set aside. It never blocks.
create function public.list_routines(p_cycle_id uuid default null)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_cycle public.cycles;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if p_cycle_id is null then
    select * into v_cycle from public.cycles c where c.owner_id = v_owner and c.status = 'current';
    if not found then
      return jsonb_build_object('cycle', null, 'commitments', '[]'::jsonb);
    end if;
  else
    select * into v_cycle from public.cycles c where c.id = p_cycle_id and c.owner_id = v_owner;
    if not found then
      raise exception 'cycle_not_found' using errcode = 'QW404';
    end if;
  end if;

  return jsonb_build_object(
    'cycle', jsonb_build_object(
      'id', v_cycle.id,
      'status', v_cycle.status,
      'startDate', v_cycle.start_date,
      'reviewDate', v_cycle.review_date,
      'timezone', v_cycle.timezone
    ),
    'commitments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'id', m.id,
          'role', m.role,
          'subquestId', m.subquest_id,
          'title', m.original_title,
          'allocationMinutes', m.allocation_minutes,
          'routineMinutes', m.routine_minutes,
          'plannedMinutes', coalesce(p.planned, 0),
          'overBudget', coalesce(p.planned, 0) > m.routine_minutes,
          'routines', coalesce(r.items, '[]'::jsonb)
        )
        order by case m.role when 'primary' then 0 else 1 end
      )
      from public.cycle_commitments m
      left join lateral (
        select sum(x.weekly_minutes)::integer as planned
        from public.routines x
        where x.commitment_id = m.id and x.owner_id = v_owner and x.status = 'active'
      ) p on true
      left join lateral (
        select jsonb_agg(public.routine_json(x) order by x.created_at, x.id) as items
        from public.routines x
        where x.commitment_id = m.id and x.owner_id = v_owner
      ) r on true
      where m.cycle_id = v_cycle.id and m.owner_id = v_owner
    ), '[]'::jsonb)
  );
end;
$$;

-- Writes ---------------------------------------------------------------------

-- Checks the fields a routine is created or changed with, and returns the weekdays
-- sorted and without repeats. Raises QW400 for anything else.
create function public.routine_clean_weekdays(p_weekdays smallint[])
returns smallint[]
language plpgsql
immutable
set search_path = ''
as $$
declare
  v_clean smallint[];
begin
  if p_weekdays is null or exists (select 1 from unnest(p_weekdays) as d where d is null) then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  select array_agg(distinct d order by d) into v_clean from unnest(p_weekdays) as d;
  if not public.routine_weekdays_ok(v_clean) then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  return v_clean;
end;
$$;

create function public.routine_check_time(p_start_time time, p_timezone text)
returns void
language plpgsql
stable
set search_path = ''
as $$
begin
  if (p_start_time is null) <> (p_timezone is null) then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  if p_timezone is not null
     and not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = p_timezone) then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
end;
$$;

create function public.create_routine(
  p_commitment_id uuid,
  p_name text,
  p_cue text,
  p_weekdays smallint[],
  p_session_minutes integer,
  p_minimum_version text,
  p_start_time time default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_commitment public.cycle_commitments;
  v_cycle public.cycles;
  v_weekdays smallint[];
  v_row public.routines;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_commitment_id is null then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  v_weekdays := public.routine_clean_weekdays(p_weekdays);
  perform public.routine_check_time(p_start_time, p_timezone);

  select * into v_commitment
  from public.cycle_commitments m
  where m.id = p_commitment_id and m.owner_id = v_owner;
  if not found then
    raise exception 'commitment_not_found' using errcode = 'QW404';
  end if;

  -- Share lock: replacing the cycle waits for this routine, or this waits for it.
  select * into v_cycle
  from public.cycles c
  where c.id = v_commitment.cycle_id and c.owner_id = v_owner
  for share;
  if not found then
    raise exception 'commitment_not_found' using errcode = 'QW404';
  end if;
  if v_cycle.status is distinct from 'current' then
    raise exception 'cycle_not_current' using errcode = 'QW003';
  end if;

  -- The table's checks refuse blank or over-long text and bad minutes (23514).
  insert into public.routines (
    owner_id, cycle_id, commitment_id, name, cue, weekdays, session_minutes,
    minimum_version, start_time, timezone
  ) values (
    v_owner, v_cycle.id, v_commitment.id, btrim(p_name), btrim(p_cue), v_weekdays,
    p_session_minutes, btrim(p_minimum_version), p_start_time, p_timezone
  )
  returning * into v_row;

  insert into public.routine_revisions (owner_id, routine_id, revision_no, kind, plan)
  values (v_owner, v_row.id, v_row.revision, 'created', public.routine_json(v_row));

  return public.routine_json(v_row);
end;
$$;

-- Changes every editable field at once. The caller sends the revision it read.
create function public.update_routine(
  p_routine_id uuid,
  p_expected_revision integer,
  p_name text,
  p_cue text,
  p_weekdays smallint[],
  p_session_minutes integer,
  p_minimum_version text,
  p_start_time time default null,
  p_timezone text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_row public.routines;
  v_status text;
  v_weekdays smallint[];
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_routine_id is null or p_expected_revision is null or p_expected_revision < 1 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  v_weekdays := public.routine_clean_weekdays(p_weekdays);
  perform public.routine_check_time(p_start_time, p_timezone);

  select * into v_row from public.routines r
  where r.id = p_routine_id and r.owner_id = v_owner
  for update;
  if not found then
    raise exception 'routine_not_found' using errcode = 'QW404';
  end if;

  select c.status into v_status from public.cycles c
  where c.id = v_row.cycle_id and c.owner_id = v_owner
  for share;
  if v_status is distinct from 'current' then
    raise exception 'cycle_not_current' using errcode = 'QW003';
  end if;
  if v_row.revision <> p_expected_revision then
    raise exception 'stale_routine' using errcode = 'QW002';
  end if;

  update public.routines r set
    name = btrim(p_name),
    cue = btrim(p_cue),
    weekdays = v_weekdays,
    session_minutes = p_session_minutes,
    minimum_version = btrim(p_minimum_version),
    start_time = p_start_time,
    timezone = p_timezone,
    revision = r.revision + 1,
    updated_at = now()
  where r.id = v_row.id
  returning * into v_row;

  insert into public.routine_revisions (owner_id, routine_id, revision_no, kind, plan)
  values (v_owner, v_row.id, v_row.revision, 'changed', public.routine_json(v_row));

  return public.routine_json(v_row);
end;
$$;

-- Pauses or resumes a routine. Missed sessions never become anything: pausing only
-- stops the routine from being offered for practice.
create function public.set_routine_status(
  p_routine_id uuid,
  p_expected_revision integer,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_row public.routines;
  v_cycle_status text;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_routine_id is null or p_expected_revision is null or p_expected_revision < 1
     or p_status is null or p_status not in ('active', 'paused') then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  select * into v_row from public.routines r
  where r.id = p_routine_id and r.owner_id = v_owner
  for update;
  if not found then
    raise exception 'routine_not_found' using errcode = 'QW404';
  end if;

  select c.status into v_cycle_status from public.cycles c
  where c.id = v_row.cycle_id and c.owner_id = v_owner
  for share;
  if v_cycle_status is distinct from 'current' then
    raise exception 'cycle_not_current' using errcode = 'QW003';
  end if;
  if v_row.revision <> p_expected_revision then
    raise exception 'stale_routine' using errcode = 'QW002';
  end if;
  if v_row.status = p_status then
    raise exception 'routine_already_in_state' using errcode = 'QW003';
  end if;

  update public.routines r set
    status = p_status,
    revision = r.revision + 1,
    updated_at = now()
  where r.id = v_row.id
  returning * into v_row;

  insert into public.routine_revisions (owner_id, routine_id, revision_no, kind, plan)
  values (
    v_owner, v_row.id, v_row.revision,
    case p_status when 'paused' then 'paused' else 'resumed' end,
    public.routine_json(v_row)
  );

  return public.routine_json(v_row);
end;
$$;

-- Records one practice: the full session or only the minimum version, with the
-- actual minutes if the caller has them, and notes. The quest, stage and project
-- come from the routine, never from the caller. Once per (owner, client request id):
-- a repeat returns the first entry whatever it says. Returns { entry, created }.
create function public.record_practice(
  p_client_request_id uuid,
  p_routine_id uuid,
  p_kind text,
  p_occurred_at timestamptz,
  p_actual_minutes integer default null,
  p_notes text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_routine public.routines;
  v_commitment public.cycle_commitments;
  v_sub public.subquests;
  v_cycle_status text;
  v_notes text;
  v_existing public.journal_entries;
  v_row public.journal_entries;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_client_request_id is null or p_routine_id is null or p_occurred_at is null
     or p_kind is null or p_kind not in ('full', 'minimum')
     or (p_actual_minutes is not null and p_actual_minutes not between 1 and 1440)
     or p_occurred_at > now() + interval '5 minutes' then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  v_notes := nullif(btrim(p_notes), '');
  if v_notes is not null and char_length(v_notes) > 2000 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  select * into v_routine from public.routines r
  where r.id = p_routine_id and r.owner_id = v_owner
  for share;
  if not found then
    raise exception 'routine_not_found' using errcode = 'QW404';
  end if;

  -- A repeat of a saved request returns what was saved, even if the routine has
  -- been paused since.
  select * into v_existing from public.journal_entries j
  where j.owner_id = v_owner and j.client_request_id = p_client_request_id;
  if found then
    if v_existing.routine_id is distinct from p_routine_id then
      raise exception 'request_id_in_use' using errcode = 'QW400';
    end if;
    return jsonb_build_object('entry', to_jsonb(v_existing), 'created', false);
  end if;

  select c.status into v_cycle_status from public.cycles c
  where c.id = v_routine.cycle_id and c.owner_id = v_owner
  for share;
  if v_cycle_status is distinct from 'current' or v_routine.status <> 'active' then
    raise exception 'routine_not_active' using errcode = 'QW003';
  end if;

  select * into v_commitment from public.cycle_commitments m
  where m.id = v_routine.commitment_id and m.owner_id = v_owner;
  select * into v_sub from public.subquests s
  where s.id = v_commitment.subquest_id and s.owner_id = v_owner;
  if not found then
    raise exception 'project_gone' using errcode = 'QW003';
  end if;

  insert into public.journal_entries (
    owner_id, client_request_id, quest_id, stage_id, subquest_id, entry_type, origin,
    occurred_at, body, routine_id, cycle_id, practice_kind, actual_minutes
  ) values (
    v_owner, p_client_request_id, v_sub.quest_id, v_sub.stage_id, v_sub.id, 'practice', 'manual',
    p_occurred_at,
    -- The body is required. With no notes it says only what kind of practice it was.
    coalesce(v_notes, case p_kind when 'minimum' then 'Minimum version' else 'Full practice' end),
    v_routine.id, v_routine.cycle_id, p_kind, p_actual_minutes
  )
  returning * into v_row;

  return jsonb_build_object('entry', to_jsonb(v_row), 'created', true);
end;
$$;

revoke all on function public.routine_weekdays_ok(smallint[]) from public, anon;
revoke all on function public.routine_json(public.routines) from public, anon;
revoke all on function public.list_routines(uuid) from public, anon;
revoke all on function public.routine_clean_weekdays(smallint[]) from public, anon;
revoke all on function public.routine_check_time(time, text) from public, anon;
revoke all on function public.create_routine(
  uuid, text, text, smallint[], integer, text, time, text
) from public, anon;
revoke all on function public.update_routine(
  uuid, integer, text, text, smallint[], integer, text, time, text
) from public, anon;
revoke all on function public.set_routine_status(uuid, integer, text) from public, anon;
revoke all on function public.record_practice(
  uuid, uuid, text, timestamptz, integer, text
) from public, anon;

grant execute on function public.routine_weekdays_ok(smallint[]) to authenticated;
grant execute on function public.routine_json(public.routines) to authenticated;
grant execute on function public.list_routines(uuid) to authenticated;
grant execute on function public.create_routine(
  uuid, text, text, smallint[], integer, text, time, text
) to authenticated;
grant execute on function public.update_routine(
  uuid, integer, text, text, smallint[], integer, text, time, text
) to authenticated;
grant execute on function public.set_routine_status(uuid, integer, text) to authenticated;
grant execute on function public.record_practice(
  uuid, uuid, text, timestamptz, integer, text
) to authenticated;

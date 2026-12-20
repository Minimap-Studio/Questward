-- Two-week and monthly cycles, part A: start a cycle (B006).
--
-- A cycle is a time-bounded commitment: a cadence, a start date, a review date,
-- the user's available minutes per week and up to two project commitments
-- (primary, optional secondary). It is not a finish date for any project.
--
-- Tables (all read-only for clients; every write goes through start_cycle):
--   * cycles: one row per cycle. status `current` or `replaced`. A partial unique
--     index allows at most one `current` cycle per user, whatever wrote the rows
--   * cycle_commitments: the snapshot taken at the start. It keeps the subquest id
--     with NO foreign key, so deleting or renaming a subquest never changes or
--     removes the history, plus the original title, outcomes and allocation.
--     routine_minutes is part of allocation_minutes, never added to it
--   * cycle_revisions: numbered, append-only decisions with a required reason. This
--     part writes only `replaced`; `change` and `early_review` are for part B
--
-- Functions:
--   * start_cycle (security definer): the one write path. Takes the owner from
--     auth.uid(), a per-user advisory lock, checks the expected current cycle, the
--     inputs and every subquest, then replaces the old cycle and inserts the new one
--     in one transaction. Errors have fixed messages and these SQLSTATEs:
--       QW400 invalid input, QW404 not found (missing or not the caller's),
--       QW002 stale (the current cycle is not the one the caller saw),
--       QW003 a subquest does not hold the active role named,
--       QW004 over capacity without acknowledgement.
--     A unique violation (23505) means a concurrent start lost the race.
--   * get_current_cycle, cycle_json, cycle_plan, compute_review_date, today_in,
--     cycle_outcomes_ok, cycle_whole_minutes: security invoker helpers
--
-- Dates are date-only. A two-week review date is start + 14 calendar days; a month
-- review date is start + 1 month, which Postgres clamps to the last day (Jan 31
-- gives Feb 28, or Feb 29 in a leap year). Neither depends on time zones or DST.
--
-- Rollback: supabase/rollback/20261224000000_create_cycles.sql

-- Pure helpers ---------------------------------------------------------------

create function public.compute_review_date(p_cadence text, p_start date)
returns date
language sql
immutable
set search_path = ''
as $$
  select case p_cadence
    when 'two_week' then p_start + 14
    when 'month' then (p_start + interval '1 month')::date
  end;
$$;

-- Today's calendar date in an IANA time zone.
create function public.today_in(p_timezone text)
returns date
language sql
stable
set search_path = ''
as $$
  select (now() at time zone p_timezone)::date;
$$;

-- 1 to 3 outcomes, each trimmed, not blank, at most 500 characters.
create function public.cycle_outcomes_ok(p_outcomes text[])
returns boolean
language sql
immutable
set search_path = ''
as $$
  select p_outcomes is not null
    and cardinality(p_outcomes) between 1 and 3
    and not exists (
      select 1 from unnest(p_outcomes) as o
      where o is null
        or char_length(o) not between 1 and 500
        or o <> regexp_replace(o, '^\s+|\s+$', '', 'g')
    );
$$;

-- A whole number of minutes between 0 and one week (10080), or null.
create function public.cycle_whole_minutes(p_value jsonb)
returns integer
language sql
immutable
set search_path = ''
as $$
  select case
    when jsonb_typeof(p_value) = 'number'
      and (p_value #>> '{}')::numeric = trunc((p_value #>> '{}')::numeric)
      and (p_value #>> '{}')::numeric between 0 and 10080
    then (p_value #>> '{}')::integer
  end;
$$;

-- Tables ---------------------------------------------------------------------

create table public.cycles (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cadence text not null check (cadence in ('two_week', 'month')),
  start_date date not null,
  review_date date not null,
  timezone text not null check (char_length(timezone) between 1 and 64),
  -- Minutes per week, for both cadences.
  available_minutes integer not null check (available_minutes between 1 and 10080),
  status text not null default 'current' check (status in ('current', 'replaced')),
  over_capacity_acknowledged boolean not null default false,
  created_at timestamptz not null default now(),
  constraint cycles_review_after_start check (review_date > start_date),
  constraint cycles_id_owner_id_key unique (id, owner_id)
);

create index cycles_owner_id_created_at_idx on public.cycles (owner_id, created_at);
-- At most one current cycle per user.
create unique index cycles_one_current_key
  on public.cycles (owner_id) where status = 'current';

create table public.cycle_commitments (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cycle_id uuid not null,
  role text not null check (role in ('primary', 'secondary')),
  -- No foreign key: the snapshot outlives the subquest.
  subquest_id uuid not null,
  original_title text not null check (char_length(original_title) between 1 and 200),
  original_outcomes text[] not null check (public.cycle_outcomes_ok(original_outcomes)),
  -- Minutes per week. Routine minutes are part of this, never added to it.
  allocation_minutes integer not null check (allocation_minutes between 1 and 10080),
  routine_minutes integer not null default 0,
  constraint cycle_commitments_routine_within_allocation
    check (routine_minutes between 0 and allocation_minutes),
  constraint cycle_commitments_cycle_role_key unique (cycle_id, role),
  constraint cycle_commitments_cycle_subquest_key unique (cycle_id, subquest_id),
  -- The cycle must have the same owner.
  constraint cycle_commitments_cycle_fkey
    foreign key (cycle_id, owner_id)
    references public.cycles (id, owner_id) on delete cascade
);

create index cycle_commitments_owner_id_idx on public.cycle_commitments (owner_id);

create table public.cycle_revisions (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cycle_id uuid not null,
  revision_no integer not null check (revision_no >= 1),
  kind text not null check (kind in ('change', 'early_review', 'replaced')),
  reason text not null check (
    char_length(btrim(reason)) > 0 and char_length(reason) between 1 and 500
  ),
  plan jsonb not null,
  created_at timestamptz not null default now(),
  constraint cycle_revisions_cycle_revision_key unique (cycle_id, revision_no),
  constraint cycle_revisions_cycle_fkey
    foreign key (cycle_id, owner_id)
    references public.cycles (id, owner_id) on delete cascade
);

create index cycle_revisions_owner_id_idx on public.cycle_revisions (owner_id);

-- Clients may read their own rows and nothing else.
alter table public.cycles enable row level security;
alter table public.cycle_commitments enable row level security;
alter table public.cycle_revisions enable row level security;
revoke all on table public.cycles from anon, authenticated;
revoke all on table public.cycle_commitments from anon, authenticated;
revoke all on table public.cycle_revisions from anon, authenticated;
grant select on table public.cycles to authenticated;
grant select on table public.cycle_commitments to authenticated;
grant select on table public.cycle_revisions to authenticated;
create policy cycles_select_own on public.cycles
  for select to authenticated using (owner_id = (select auth.uid()));
create policy cycle_commitments_select_own on public.cycle_commitments
  for select to authenticated using (owner_id = (select auth.uid()));
create policy cycle_revisions_select_own on public.cycle_revisions
  for select to authenticated using (owner_id = (select auth.uid()));

-- Reads ----------------------------------------------------------------------

-- A cycle's plan as JSON: its dates and available minutes and its commitments
-- (primary first). Only the caller's own cycle; anything else is null.
create function public.cycle_plan(p_cycle_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'cadence', c.cadence,
    'startDate', c.start_date,
    'reviewDate', c.review_date,
    'timezone', c.timezone,
    'availableMinutes', c.available_minutes,
    'commitments', coalesce((
      select jsonb_agg(
        jsonb_build_object(
          'role', m.role,
          'subquestId', m.subquest_id,
          'title', m.original_title,
          'outcomes', to_jsonb(m.original_outcomes),
          'allocationMinutes', m.allocation_minutes,
          'routineMinutes', m.routine_minutes
        )
        order by case m.role when 'primary' then 0 else 1 end
      )
      from public.cycle_commitments m
      where m.cycle_id = c.id and m.owner_id = c.owner_id
    ), '[]'::jsonb)
  )
  from public.cycles c
  where c.id = p_cycle_id and c.owner_id = auth.uid();
$$;

-- What GET /api/cycles/current returns for one cycle. Part A has no changes, so
-- `current` equals `original`; part B applies revisions to `current` only.
create function public.cycle_json(p_cycle_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object(
    'cycle', jsonb_build_object(
      'id', c.id,
      'cadence', c.cadence,
      'startDate', c.start_date,
      'reviewDate', c.review_date,
      'timezone', c.timezone,
      'availableMinutes', c.available_minutes,
      'status', c.status,
      'overCapacityAcknowledged', c.over_capacity_acknowledged,
      'createdAt', c.created_at
    ),
    'original', public.cycle_plan(c.id),
    'current', public.cycle_plan(c.id),
    'revisionNo', coalesce((
      select max(r.revision_no) from public.cycle_revisions r
      where r.cycle_id = c.id and r.owner_id = c.owner_id
    ), 0),
    -- Reaching the review date only means "ready for review". Nothing else happens.
    'reviewReady', public.today_in(c.timezone) >= c.review_date
  )
  from public.cycles c
  where c.id = p_cycle_id and c.owner_id = auth.uid();
$$;

create function public.get_current_cycle()
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select public.cycle_json(c.id)
     from public.cycles c
     where c.owner_id = auth.uid() and c.status = 'current'),
    jsonb_build_object(
      'cycle', null, 'original', null, 'current', null,
      'revisionNo', 0, 'reviewReady', false
    )
  );
$$;

-- Start or replace --------------------------------------------------------------

-- p_commitments: [{role, subquestId, outcomes[], allocationMinutes, routineMinutes}].
-- Titles are read from the subquest row, never from the caller.
create function public.start_cycle(
  p_cadence text,
  p_start_date date,
  p_timezone text,
  p_available_minutes integer,
  p_commitments jsonb,
  p_acknowledge boolean,
  p_expected_current_cycle_id uuid,
  p_replace_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_ack boolean := coalesce(p_acknowledge, false);
  v_reason text;
  v_current public.cycles;
  v_has_current boolean;
  v_new_id uuid;
  v_item jsonb;
  v_clean jsonb := '[]'::jsonb;
  v_role text;
  v_sub uuid;
  v_alloc integer;
  v_routine integer;
  v_outcomes text[];
  v_row public.subquests;
  v_total bigint := 0;
  v_primaries integer := 0;
  v_secondaries integer := 0;
  v_seen uuid[] := '{}';
  v_over boolean;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  -- Input that needs no data. Anything wrong is QW400, before any lock.
  if p_cadence is null or p_cadence not in ('two_week', 'month')
     or p_start_date is null or not isfinite(p_start_date)
     or p_timezone is null
     or not exists (select 1 from pg_catalog.pg_timezone_names n where n.name = p_timezone)
     or p_available_minutes is null or p_available_minutes not between 1 and 10080
     or p_commitments is null or jsonb_typeof(p_commitments) <> 'array'
     or jsonb_array_length(p_commitments) not between 1 and 2 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  -- No backdating: today in the chosen time zone, or later.
  if p_start_date < public.today_in(p_timezone) then
    raise exception 'start_in_past' using errcode = 'QW400';
  end if;

  v_reason := nullif(regexp_replace(p_replace_reason, '^\s+|\s+$', '', 'g'), '');
  if v_reason is not null and char_length(v_reason) > 500 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  for v_item in select e.value from jsonb_array_elements(p_commitments) as e loop
    if jsonb_typeof(v_item) <> 'object'
       or jsonb_typeof(v_item -> 'role') is distinct from 'string'
       or (v_item ->> 'role') not in ('primary', 'secondary')
       or jsonb_typeof(v_item -> 'subquestId') is distinct from 'string'
       or (v_item ->> 'subquestId') !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
       or jsonb_typeof(v_item -> 'outcomes') is distinct from 'array' then
      raise exception 'invalid_input' using errcode = 'QW400';
    end if;

    v_role := v_item ->> 'role';
    v_sub := (v_item ->> 'subquestId')::uuid;
    v_alloc := public.cycle_whole_minutes(v_item -> 'allocationMinutes');
    v_routine := case
      when v_item -> 'routineMinutes' is null then 0
      else public.cycle_whole_minutes(v_item -> 'routineMinutes')
    end;
    if v_alloc is null or v_alloc < 1 or v_routine is null or v_routine > v_alloc then
      raise exception 'invalid_input' using errcode = 'QW400';
    end if;

    if exists (
      select 1 from jsonb_array_elements(v_item -> 'outcomes') as o
      where jsonb_typeof(o.value) <> 'string'
    ) then
      raise exception 'invalid_input' using errcode = 'QW400';
    end if;
    select coalesce(array_agg(regexp_replace(t.o, '^\s+|\s+$', '', 'g') order by t.ord), '{}')
    into v_outcomes
    from jsonb_array_elements_text(v_item -> 'outcomes') with ordinality as t(o, ord);
    if not public.cycle_outcomes_ok(v_outcomes) then
      raise exception 'invalid_input' using errcode = 'QW400';
    end if;

    if v_sub = any (v_seen) then
      raise exception 'invalid_input' using errcode = 'QW400';
    end if;
    v_seen := v_seen || v_sub;
    if v_role = 'primary' then v_primaries := v_primaries + 1; else v_secondaries := v_secondaries + 1; end if;

    -- Routine minutes are inside the allocation: only the allocation is counted.
    v_total := v_total + v_alloc;
    v_clean := v_clean || jsonb_build_array(jsonb_build_object(
      'role', v_role,
      'subquestId', v_sub,
      'outcomes', to_jsonb(v_outcomes),
      'allocationMinutes', v_alloc,
      'routineMinutes', v_routine
    ));
  end loop;
  if v_primaries <> 1 or v_secondaries > 1 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  -- One start or replace at a time per user. A second request waits here, then
  -- sees the first one's cycle and is refused as stale.
  perform pg_advisory_xact_lock(hashtextextended('questward:cycles:' || v_owner::text, 0));

  select * into v_current
  from public.cycles c
  where c.owner_id = v_owner and c.status = 'current'
  for update;
  v_has_current := found;

  if p_expected_current_cycle_id is null then
    if v_has_current then
      raise exception 'stale_cycle' using errcode = 'QW002';
    end if;
  else
    if not exists (
      select 1 from public.cycles c
      where c.id = p_expected_current_cycle_id and c.owner_id = v_owner
    ) then
      raise exception 'cycle_not_found' using errcode = 'QW404';
    end if;
    if not v_has_current or v_current.id <> p_expected_current_cycle_id then
      raise exception 'stale_cycle' using errcode = 'QW002';
    end if;
  end if;

  if v_has_current and v_reason is null then
    raise exception 'reason_required' using errcode = 'QW400';
  end if;

  -- Each subquest is the caller's and holds the role it is committed to now.
  for v_item in select e.value from jsonb_array_elements(v_clean) as e loop
    select * into v_row
    from public.subquests s
    where s.id = (v_item ->> 'subquestId')::uuid and s.owner_id = v_owner
    for share;
    if not found then
      raise exception 'subquest_not_found' using errcode = 'QW404';
    end if;
    if v_row.status <> 'active' or v_row.active_role is distinct from (v_item ->> 'role') then
      raise exception 'subquest_not_active' using errcode = 'QW003';
    end if;
  end loop;

  -- Over capacity needs an explicit yes. Available minutes are never changed.
  v_over := v_total > p_available_minutes;
  if v_over and not v_ack then
    raise exception 'capacity_exceeded' using errcode = 'QW004';
  end if;

  if v_has_current then
    insert into public.cycle_revisions (owner_id, cycle_id, revision_no, kind, reason, plan)
    values (
      v_owner,
      v_current.id,
      coalesce((select max(r.revision_no) from public.cycle_revisions r
                where r.cycle_id = v_current.id), 0) + 1,
      'replaced',
      v_reason,
      public.cycle_plan(v_current.id)
    );
    update public.cycles set status = 'replaced' where id = v_current.id;
  end if;

  insert into public.cycles (
    owner_id, cadence, start_date, review_date, timezone, available_minutes,
    status, over_capacity_acknowledged
  )
  values (
    v_owner, p_cadence, p_start_date, public.compute_review_date(p_cadence, p_start_date),
    p_timezone, p_available_minutes, 'current', v_over and v_ack
  )
  returning id into v_new_id;

  -- Titles come from the subquest rows, never from the caller.
  insert into public.cycle_commitments (
    owner_id, cycle_id, role, subquest_id, original_title, original_outcomes,
    allocation_minutes, routine_minutes
  )
  select v_owner, v_new_id, c.value ->> 'role', s.id, s.title,
         array(select jsonb_array_elements_text(c.value -> 'outcomes')),
         (c.value ->> 'allocationMinutes')::integer,
         (c.value ->> 'routineMinutes')::integer
  from jsonb_array_elements(v_clean) as c
  join public.subquests s
    on s.id = (c.value ->> 'subquestId')::uuid and s.owner_id = v_owner;

  return public.cycle_json(v_new_id);
end;
$$;

-- Nothing here is callable signed out. Only the two entry points are callable by
-- signed-in users, plus the invoker helpers they use.
revoke all on function public.start_cycle(text, date, text, integer, jsonb, boolean, uuid, text)
  from public, anon;
revoke all on function public.get_current_cycle() from public, anon;
revoke all on function public.cycle_json(uuid) from public, anon;
revoke all on function public.cycle_plan(uuid) from public, anon;
revoke all on function public.compute_review_date(text, date) from public, anon;
revoke all on function public.today_in(text) from public, anon;
revoke all on function public.cycle_outcomes_ok(text[]) from public, anon;
revoke all on function public.cycle_whole_minutes(jsonb) from public, anon;
grant execute on function public.start_cycle(text, date, text, integer, jsonb, boolean, uuid, text)
  to authenticated;
grant execute on function public.get_current_cycle() to authenticated;
grant execute on function public.cycle_json(uuid) to authenticated;
grant execute on function public.cycle_plan(uuid) to authenticated;
grant execute on function public.compute_review_date(text, date) to authenticated;
grant execute on function public.today_in(text) to authenticated;
grant execute on function public.cycle_outcomes_ok(text[]) to authenticated;
grant execute on function public.cycle_whole_minutes(jsonb) to authenticated;

-- The quest journal and the resume point (B012).
--
-- The journal itself is B011's journal_entries. This adds what makes it a history
-- and a way back into the work:
--   * an index for reading one quest's entries newest first, and list_journal: a
--     keyset-paged read (occurred_at, then created_at, then id, all descending) that
--     returns each entry with the titles of its stage, project and milestone
--   * subquest_resume_points: one row per project holding its current resume note
--   * triggers on journal_entries that keep that row right whoever writes an entry
--   * replace_resume_note / clear_resume_note / get_resume_point
--
-- The resume point is the most recently SAVED resume-note change for a project, by
-- save sequence: its `version` goes up by one on every change and only a change moves
-- it, never occurred_at. So an old entry saved late with a note wins, and a backdated
-- practice note without one leaves the point alone. Deleting the entry that supplied
-- the note empties the point; it never falls back to an older note. (There is no soft
-- delete in B011's table. If one is added, it must empty the point the same way.)
--
-- Replacing a note is one function: it checks the version the caller read, adds a
-- dated `reflection` entry carrying the note (so earlier notes stay in the journal),
-- and the trigger moves the point, all in one transaction. Clearing only empties the
-- point. Errors have fixed messages and these SQLSTATEs:
--   QW400 invalid input   QW404 not found (missing or not the caller's)
--   QW002 stale version (the note changed since the caller read it)
--
-- Rollback: supabase/rollback/20261227000000_journal_resume_point.sql

create index journal_entries_quest_timeline_idx
  on public.journal_entries (quest_id, occurred_at desc, created_at desc, id desc);

create table public.subquest_resume_points (
  subquest_id uuid primary key,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The entry that supplied the note. No foreign key: when that entry is deleted the
  -- trigger empties the point, and nothing may point at a row that is gone.
  source_entry_id uuid,
  note text check (note is null or (char_length(btrim(note)) > 0 and char_length(note) <= 1000)),
  version bigint not null default 0 check (version >= 0),
  updated_at timestamptz not null default now(),
  constraint subquest_resume_points_source_needs_note check (source_entry_id is null or note is not null),
  -- The point and its subquest must have the same owner.
  constraint subquest_resume_points_subquest_fkey
    foreign key (subquest_id, owner_id)
    references public.subquests (id, owner_id) on delete cascade
);

create index subquest_resume_points_owner_id_idx on public.subquest_resume_points (owner_id);
create index subquest_resume_points_source_entry_id_idx
  on public.subquest_resume_points (source_entry_id);

-- Clients read their own and write nothing: only the functions and the trigger do.
alter table public.subquest_resume_points enable row level security;
revoke all on table public.subquest_resume_points from anon, authenticated;
grant select on table public.subquest_resume_points to authenticated;
create policy subquest_resume_points_select_own on public.subquest_resume_points
  for select to authenticated using (owner_id = (select auth.uid()));

-- Keeping the point right ------------------------------------------------------

-- Runs after every insert, update of resume_note and delete on journal_entries,
-- whoever caused it. Only a real change to an entry's resume note moves the point.
create function public.journal_resume_sync()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_note text;
begin
  if tg_op = 'DELETE' then
    -- Whatever this entry supplied is gone, and nothing older takes its place.
    update public.subquest_resume_points p
    set note = null, source_entry_id = null, version = p.version + 1, updated_at = now()
    where p.source_entry_id = old.id;
    return old;
  end if;

  if tg_op = 'UPDATE' and new.resume_note is not distinct from old.resume_note then
    return new;
  end if;

  v_note := nullif(btrim(new.resume_note), '');
  if v_note is not null and new.subquest_id is not null then
    insert into public.subquest_resume_points as p
      (subquest_id, owner_id, source_entry_id, note, version, updated_at)
    values (new.subquest_id, new.owner_id, new.id, v_note, 1, now())
    on conflict (subquest_id) do update
      set source_entry_id = excluded.source_entry_id,
          note = excluded.note,
          version = p.version + 1,
          updated_at = now();
  elsif tg_op = 'UPDATE' then
    -- The note was taken off the entry that supplied the point.
    update public.subquest_resume_points p
    set note = null, source_entry_id = null, version = p.version + 1, updated_at = now()
    where p.source_entry_id = new.id;
  end if;
  return new;
end;
$$;

create trigger journal_entries_resume_sync
  after insert or delete on public.journal_entries
  for each row execute function public.journal_resume_sync();
create trigger journal_entries_resume_sync_update
  after update of resume_note on public.journal_entries
  for each row execute function public.journal_resume_sync();

-- Existing entries: for each project, the newest SAVED entry that carries a note.
insert into public.subquest_resume_points (subquest_id, owner_id, source_entry_id, note, version)
select distinct on (e.subquest_id)
  e.subquest_id, e.owner_id, e.id, nullif(btrim(e.resume_note), ''), 1
from public.journal_entries e
where e.subquest_id is not null and nullif(btrim(e.resume_note), '') is not null
order by e.subquest_id, e.created_at desc, e.id desc;

-- Reading and changing the point --------------------------------------------------

-- The point as the API shows it. A project that has none yet is version 0, no note.
create function public.resume_point_json(p_subquest_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select coalesce(
    (select jsonb_build_object('note', p.note, 'version', p.version, 'updatedAt', p.updated_at)
     from public.subquest_resume_points p
     where p.subquest_id = p_subquest_id and p.owner_id = auth.uid()),
    jsonb_build_object('note', null, 'version', 0, 'updatedAt', null)
  );
$$;

create function public.get_resume_point(p_subquest_id uuid)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_subquest_id is null
     or not exists (
       select 1 from public.subquests s
       where s.id = p_subquest_id and s.owner_id = auth.uid()
     ) then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;
  return public.resume_point_json(p_subquest_id);
end;
$$;

-- Locks the point row (making it, at version 0, if there is none) and checks the
-- version the caller read. Shared by replace and clear.
create function public.lock_resume_point(p_subquest_id uuid, p_owner uuid, p_expected bigint)
returns public.subquest_resume_points
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row public.subquest_resume_points;
begin
  insert into public.subquest_resume_points (subquest_id, owner_id)
  values (p_subquest_id, p_owner)
  on conflict (subquest_id) do nothing;

  select * into v_row from public.subquest_resume_points p
  where p.subquest_id = p_subquest_id and p.owner_id = p_owner
  for update;
  if v_row.version <> p_expected then
    raise exception 'stale_resume_point' using errcode = 'QW002';
  end if;
  return v_row;
end;
$$;

-- Replaces the note: a new dated journal entry carries it, and the trigger moves the
-- point. Earlier notes stay in the journal. Returns the new point.
create function public.replace_resume_note(
  p_subquest_id uuid,
  p_note text,
  p_expected_version bigint
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_sub public.subquests;
  v_note text;
  v_point public.subquest_resume_points;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  v_note := nullif(regexp_replace(p_note, '^\s+|\s+$', '', 'g'), '');
  if p_subquest_id is null or p_expected_version is null or p_expected_version < 0
     or v_note is null or char_length(v_note) > 1000 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;

  select * into v_sub from public.subquests s
  where s.id = p_subquest_id and s.owner_id = v_owner;
  if not found then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;

  v_point := public.lock_resume_point(v_sub.id, v_owner, p_expected_version);

  insert into public.journal_entries (
    owner_id, quest_id, stage_id, subquest_id, entry_type, origin, occurred_at,
    body, resume_note, client_request_id
  ) values (
    v_owner, v_sub.quest_id, v_sub.stage_id, v_sub.id, 'reflection', 'manual', now(),
    v_note, v_note, gen_random_uuid()
  );

  return public.resume_point_json(v_sub.id);
end;
$$;

-- Clears the note. Only the point is emptied; no journal entry is added or removed.
create function public.clear_resume_note(p_subquest_id uuid, p_expected_version bigint)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_point public.subquest_resume_points;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_subquest_id is null or p_expected_version is null or p_expected_version < 0 then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  if not exists (
    select 1 from public.subquests s where s.id = p_subquest_id and s.owner_id = v_owner
  ) then
    raise exception 'subquest_not_found' using errcode = 'QW404';
  end if;

  v_point := public.lock_resume_point(p_subquest_id, v_owner, p_expected_version);
  -- Nothing to clear: leave the version alone.
  if v_point.note is not null then
    update public.subquest_resume_points p
    set note = null, source_entry_id = null, version = p.version + 1, updated_at = now()
    where p.subquest_id = p_subquest_id;
  end if;
  return public.resume_point_json(p_subquest_id);
end;
$$;

-- The journal ----------------------------------------------------------------------

-- One page of a quest's entries, newest first by when they happened, then when they
-- were saved, then id. Keyset paging: the cursor is the last entry's three values,
-- as text so microseconds survive. Runs as the caller, so another user's quest is
-- simply not found. Parent titles come from the same rows the caller can see: a
-- title that is null with an id present means the parent is missing.
create function public.list_journal(
  p_quest_id uuid,
  p_limit integer default 20,
  p_after_occurred text default null,
  p_after_created text default null,
  p_after_id uuid default null
)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  v_owner uuid := auth.uid();
  v_after_occurred timestamptz;
  v_after_created timestamptz;
  v_has_cursor boolean := p_after_occurred is not null;
  v_entries jsonb;
  v_count integer;
  v_last jsonb;
begin
  if v_owner is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;
  if p_quest_id is null or p_limit is null or p_limit not between 1 and 50
     or (p_after_created is not null) <> v_has_cursor
     or (p_after_id is not null) <> v_has_cursor then
    raise exception 'invalid_input' using errcode = 'QW400';
  end if;
  if not exists (select 1 from public.quests q where q.id = p_quest_id and q.owner_id = v_owner) then
    raise exception 'quest_not_found' using errcode = 'QW404';
  end if;
  if v_has_cursor then
    -- A value that is not a timestamp raises class 22, which is a 400.
    v_after_occurred := p_after_occurred::timestamptz;
    v_after_created := p_after_created::timestamptz;
  end if;

  with page as (
    select e.*
    from public.journal_entries e
    where e.quest_id = p_quest_id and e.owner_id = v_owner
      and (
        not v_has_cursor
        or (e.occurred_at, e.created_at, e.id) < (v_after_occurred, v_after_created, p_after_id)
      )
    order by e.occurred_at desc, e.created_at desc, e.id desc
    limit p_limit + 1
  ), numbered as (
    select page.*, row_number() over (order by page.occurred_at desc, page.created_at desc, page.id desc) as n
    from page
  )
  select
    coalesce(jsonb_agg(
      jsonb_build_object(
        'id', n.id,
        'entryType', n.entry_type,
        'origin', n.origin,
        'occurredAt', to_char(n.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'createdAt', to_char(n.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"'),
        'body', n.body,
        'workUrl', n.work_url,
        'workStatus', n.work_status,
        'contribution', n.contribution,
        'result', n.result,
        'lesson', n.lesson,
        'resumeNote', n.resume_note,
        'stage', case when n.stage_id is null then null
                 else jsonb_build_object('id', n.stage_id, 'title', st.title) end,
        'subquest', case when n.subquest_id is null then null
                    else jsonb_build_object('id', n.subquest_id, 'title', sq.title) end,
        'milestone', case when n.milestone_id is null then null
                     else jsonb_build_object('id', n.milestone_id, 'title', ms.title) end
      )
      order by n.n
    ) filter (where n.n <= p_limit), '[]'::jsonb),
    count(*)
  into v_entries, v_count
  from numbered n
  left join public.quest_stages st on st.id = n.stage_id and st.owner_id = v_owner
  left join public.subquests sq on sq.id = n.subquest_id and sq.owner_id = v_owner
  left join public.milestones ms on ms.id = n.milestone_id and ms.owner_id = v_owner;

  if v_count > p_limit then
    v_last := v_entries -> (p_limit - 1);
    return jsonb_build_object(
      'entries', v_entries,
      'nextCursor', jsonb_build_object(
        'occurredAt', v_last ->> 'occurredAt',
        'createdAt', v_last ->> 'createdAt',
        'id', v_last ->> 'id'
      )
    );
  end if;
  return jsonb_build_object('entries', v_entries, 'nextCursor', null);
end;
$$;

revoke all on function public.journal_resume_sync() from public, anon, authenticated;
revoke all on function public.resume_point_json(uuid) from public, anon;
revoke all on function public.get_resume_point(uuid) from public, anon;
revoke all on function public.lock_resume_point(uuid, uuid, bigint) from public, anon, authenticated;
revoke all on function public.replace_resume_note(uuid, text, bigint) from public, anon;
revoke all on function public.clear_resume_note(uuid, bigint) from public, anon;
revoke all on function public.list_journal(uuid, integer, text, text, uuid) from public, anon;

grant execute on function public.resume_point_json(uuid) to authenticated;
grant execute on function public.get_resume_point(uuid) to authenticated;
grant execute on function public.replace_resume_note(uuid, text, bigint) to authenticated;
grant execute on function public.clear_resume_note(uuid, bigint) to authenticated;
grant execute on function public.list_journal(uuid, integer, text, text, uuid) to authenticated;

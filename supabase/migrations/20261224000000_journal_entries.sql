-- Quick journal capture (B011).
--   * journal_entries: a private, self-reported record of progress. Owner and
--     author are the same user. Entries are insert-only for clients.
--   * a before-insert trigger checks that the quest, stage, subquest and
--     milestone are visible to the caller and belong together
--   * create_journal_entry: idempotent insert keyed by (owner, client request id)
--   * a stage with journal entries counts as referenced (archive, not delete)
-- Rollback: supabase/rollback/20261224000000_journal_entries.sql

create table public.journal_entries (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  quest_id uuid not null,
  stage_id uuid,
  subquest_id uuid,
  milestone_id uuid,
  entry_type text not null check (
    entry_type in
      ('practice', 'artifact', 'feedback', 'reflection', 'decision', 'milestone', 'review')
  ),
  -- 'system' is for entries the app writes itself (later tasks). Clients cannot.
  origin text not null default 'manual' check (origin in ('manual', 'system')),
  occurred_at timestamptz not null,
  created_at timestamptz not null default now(),
  body text not null check (char_length(btrim(body)) > 0 and char_length(body) <= 2000),
  work_url text check (
    char_length(work_url) <= 2048 and work_url ~* '^https?://[^[:space:]]+$'
  ),
  work_status text check (work_status in ('draft', 'published')),
  contribution text check (char_length(contribution) <= 1000),
  result text check (char_length(result) <= 1000),
  lesson text check (char_length(lesson) <= 1000),
  resume_note text check (char_length(resume_note) <= 1000),
  client_request_id uuid not null,
  constraint journal_entries_request_key unique (owner_id, client_request_id),
  -- Foreign keys take the default NO ACTION, not RESTRICT: it is checked at the
  -- end of the statement, so deleting a user (which cascades to quests and to
  -- these rows together) still works. Deleting a quest, subquest or milestone
  -- that has entries is refused.
  constraint journal_entries_quest_fkey
    foreign key (quest_id, owner_id)
    references public.quests (id, owner_id),
  constraint journal_entries_stage_fkey
    foreign key (stage_id, quest_id)
    references public.quest_stages (id, quest_id),
  constraint journal_entries_subquest_fkey
    foreign key (subquest_id, owner_id)
    references public.subquests (id, owner_id),
  constraint journal_entries_milestone_fkey
    foreign key (milestone_id, owner_id)
    references public.milestones (id, owner_id)
);

create index journal_entries_owner_quest_occurred_idx
  on public.journal_entries (owner_id, quest_id, occurred_at desc);
create index journal_entries_quest_id_owner_id_idx on public.journal_entries (quest_id, owner_id);
create index journal_entries_stage_id_quest_id_idx on public.journal_entries (stage_id, quest_id);
create index journal_entries_subquest_id_owner_id_idx
  on public.journal_entries (subquest_id, owner_id);
create index journal_entries_milestone_id_owner_id_idx
  on public.journal_entries (milestone_id, owner_id);

-- Row-level security: owners read their own entries and add manual ones. There is
-- no update or delete path: privileges are revoked, and no policy allows either.
alter table public.journal_entries enable row level security;
revoke all on table public.journal_entries from anon, authenticated;
grant select, insert on table public.journal_entries to authenticated;

create policy journal_entries_select_own on public.journal_entries for select to authenticated
  using (owner_id = (select auth.uid()));
create policy journal_entries_insert_own on public.journal_entries for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and origin = 'manual'
    and entry_type not in ('decision', 'review')
  );

-- Runs as the caller, so row-level security applies and another user's rows look
-- missing. QW404: something is missing or not the caller's (one code, so
-- existence is not leaked). QW400: it exists but is under another quest or
-- parent. The hint names the field. Messages are fixed: nothing user-written.
create function public.check_journal_entry_links()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_stage_quest uuid;
  v_sub_quest uuid;
  v_sub_stage uuid;
  v_ms_sub uuid;
  v_ms_quest uuid;
  v_ms_stage uuid;
begin
  if not exists (select 1 from public.quests where id = new.quest_id) then
    raise exception 'journal_link_not_found' using errcode = 'QW404', hint = 'questId';
  end if;

  if new.stage_id is not null then
    select quest_id into v_stage_quest from public.quest_stages where id = new.stage_id;
    if not found then
      raise exception 'journal_link_not_found' using errcode = 'QW404', hint = 'stageId';
    end if;
  end if;

  if new.subquest_id is not null then
    select quest_id, stage_id into v_sub_quest, v_sub_stage
    from public.subquests where id = new.subquest_id;
    if not found then
      raise exception 'journal_link_not_found' using errcode = 'QW404', hint = 'subquestId';
    end if;
  end if;

  if new.milestone_id is not null then
    select m.subquest_id, s.quest_id, s.stage_id into v_ms_sub, v_ms_quest, v_ms_stage
    from public.milestones m
    join public.subquests s on s.id = m.subquest_id
    where m.id = new.milestone_id;
    if not found then
      raise exception 'journal_link_not_found' using errcode = 'QW404', hint = 'milestoneId';
    end if;
  end if;

  if new.stage_id is not null and v_stage_quest <> new.quest_id then
    raise exception 'journal_link_mismatch' using errcode = 'QW400', hint = 'stageId';
  end if;
  if new.subquest_id is not null then
    if v_sub_quest <> new.quest_id
       or (new.stage_id is not null and v_sub_stage <> new.stage_id) then
      raise exception 'journal_link_mismatch' using errcode = 'QW400', hint = 'subquestId';
    end if;
  end if;
  if new.milestone_id is not null then
    if v_ms_quest <> new.quest_id
       or (new.subquest_id is not null and v_ms_sub <> new.subquest_id)
       or (new.stage_id is not null and v_ms_stage <> new.stage_id) then
      raise exception 'journal_link_mismatch' using errcode = 'QW400', hint = 'milestoneId';
    end if;
  end if;

  return new;
end;
$$;

create trigger journal_entries_check_links before insert on public.journal_entries
  for each row execute function public.check_journal_entry_links();

revoke all on function public.check_journal_entry_links() from public, anon;

-- Saves an entry once per (owner, client request id). A repeat returns the first
-- entry, whatever the repeat's payload says. Returns { entry, created }.
create function public.create_journal_entry(
  p_client_request_id uuid,
  p_quest_id uuid,
  p_entry_type text,
  p_occurred_at timestamptz,
  p_body text,
  p_stage_id uuid default null,
  p_subquest_id uuid default null,
  p_milestone_id uuid default null,
  p_work_url text default null,
  p_work_status text default null,
  p_contribution text default null,
  p_result text default null,
  p_lesson text default null,
  p_resume_note text default null
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_row public.journal_entries;
  v_created boolean := true;
begin
  insert into public.journal_entries (
    client_request_id, quest_id, stage_id, subquest_id, milestone_id, entry_type,
    occurred_at, body, work_url, work_status, contribution, result, lesson, resume_note
  ) values (
    p_client_request_id, p_quest_id, p_stage_id, p_subquest_id, p_milestone_id, p_entry_type,
    p_occurred_at, p_body, p_work_url, p_work_status, p_contribution, p_result, p_lesson,
    p_resume_note
  )
  on conflict (owner_id, client_request_id) do nothing
  returning * into v_row;

  if v_row.id is null then
    v_created := false;
    select * into v_row from public.journal_entries
    where owner_id = (select auth.uid()) and client_request_id = p_client_request_id;
  end if;

  return jsonb_build_object('entry', to_jsonb(v_row), 'created', v_created);
end;
$$;

revoke all on function public.create_journal_entry(
  uuid, uuid, text, timestamptz, text, uuid, uuid, uuid, text, text, text, text, text, text
) from public, anon;
grant execute on function public.create_journal_entry(
  uuid, uuid, text, timestamptz, text, uuid, uuid, uuid, text, text, text, text, text, text
) to authenticated;

-- Entries point at stages now, so a stage with entries can be archived but not
-- deleted.
create or replace function public.stage_is_referenced(p_stage_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.subquests where stage_id = p_stage_id)
      or exists (select 1 from public.evidence_links where stage_id = p_stage_id)
      or exists (select 1 from public.journal_entries where stage_id = p_stage_id);
$$;

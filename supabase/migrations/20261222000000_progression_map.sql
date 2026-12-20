-- Progression map (B008).
--   * stages gain remaining_questions (a list of text, no edit UI yet)
--   * evidence_links: a label and optional web address pointing at a stage or a
--     skill (no create/edit UI yet, that is B013)
--   * a stage with direct evidence links counts as referenced, so it can be
--     archived but not deleted
-- Rollback: supabase/rollback/20261222000000_progression_map.sql

alter table public.quest_stages
  add column remaining_questions text[]
    constraint quest_stages_remaining_questions_check check (
      cardinality(remaining_questions) <= 20
      and char_length(array_to_string(remaining_questions, '')) <= 5000
    );

create table public.evidence_links (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  label text not null check (
    char_length(btrim(label)) between 1 and 200 and char_length(label) <= 200
  ),
  url text check (char_length(url) <= 2000),
  stage_id uuid,
  skill_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- Evidence belongs to a stage, a skill, or both.
  constraint evidence_links_parent_check check (stage_id is not null or skill_id is not null),
  -- A null stage_id or skill_id skips its foreign key; owner_id is never null.
  constraint evidence_links_stage_fkey
    foreign key (stage_id, owner_id)
    references public.quest_stages (id, owner_id) on delete cascade,
  constraint evidence_links_skill_fkey
    foreign key (skill_id, owner_id)
    references public.skills (id, owner_id) on delete cascade
);

create index evidence_links_owner_id_idx on public.evidence_links (owner_id);
create index evidence_links_stage_id_owner_id_idx on public.evidence_links (stage_id, owner_id);
create index evidence_links_skill_id_owner_id_idx on public.evidence_links (skill_id, owner_id);

create trigger evidence_links_touch before update on public.evidence_links
  for each row execute function public.touch_row();

alter table public.evidence_links enable row level security;
revoke all on table public.evidence_links from anon, authenticated;
grant select, insert, update, delete on table public.evidence_links to authenticated;

create policy evidence_links_select_own on public.evidence_links for select to authenticated
  using (owner_id = (select auth.uid()));
create policy evidence_links_insert_own on public.evidence_links for insert to authenticated
  with check (owner_id = (select auth.uid()));
create policy evidence_links_update_own on public.evidence_links for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));
create policy evidence_links_delete_own on public.evidence_links for delete to authenticated
  using (owner_id = (select auth.uid()));

-- Evidence linked straight to a stage now counts. Evidence linked only through a
-- skill does not: the skill link is not recorded work on the stage.
create or replace function public.stage_is_referenced(p_stage_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.subquests where stage_id = p_stage_id)
      or exists (select 1 from public.evidence_links where stage_id = p_stage_id);
$$;

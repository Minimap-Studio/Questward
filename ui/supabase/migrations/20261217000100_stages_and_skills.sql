-- Stages, readiness criteria, skills and stage-skill links (B002, slice 1).
-- Every child references its parent by (parent_id, owner_id), so a row cannot
-- point at another user's parent even when row-level security is bypassed.
-- Rollback: supabase/rollback/20261217000100_stages_and_skills.sql

create table public.quest_stages (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  quest_id uuid not null,
  title text not null check (
    char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200
  ),
  purpose text check (char_length(purpose) <= 5000),
  position integer not null check (position >= 0),
  pilot_suggestion text check (char_length(pilot_suggestion) <= 5000),
  -- The user's own assessment that this stage is available to start.
  assessed_available boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  constraint quest_stages_id_owner_id_key unique (id, owner_id),
  -- Lets quests and subquests check that a stage belongs to a given quest.
  constraint quest_stages_id_quest_id_key unique (id, quest_id),
  -- Deferrable so positions can be swapped inside one transaction.
  constraint quest_stages_quest_id_position_key
    unique (quest_id, position) deferrable initially immediate,
  constraint quest_stages_quest_fkey
    foreign key (quest_id, owner_id)
    references public.quests (id, owner_id) on delete cascade
);

create index quest_stages_owner_id_idx on public.quest_stages (owner_id);
create index quest_stages_quest_id_owner_id_idx on public.quest_stages (quest_id, owner_id);

-- The quest's current stage must be one of its own stages. Deleting that stage
-- clears the pointer instead of blocking.
alter table public.quests
  add column current_stage_id uuid,
  add constraint quests_current_stage_fkey
    foreign key (current_stage_id, id)
    references public.quest_stages (id, quest_id)
    on delete set null (current_stage_id);

create index quests_current_stage_id_idx on public.quests (current_stage_id, id);

create table public.stage_criteria (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  stage_id uuid not null,
  description text not null check (
    char_length(btrim(description)) > 0 and char_length(description) <= 2000
  ),
  position integer not null check (position >= 0),
  assessment text not null default 'not_assessed'
    check (assessment in ('not_assessed', 'not_met', 'met')),
  assessed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  constraint stage_criteria_id_owner_id_key unique (id, owner_id),
  constraint stage_criteria_stage_fkey
    foreign key (stage_id, owner_id)
    references public.quest_stages (id, owner_id) on delete cascade
);

create index stage_criteria_owner_id_idx on public.stage_criteria (owner_id);
create index stage_criteria_stage_id_owner_id_idx on public.stage_criteria (stage_id, owner_id);

create table public.skills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (
    char_length(btrim(name)) between 1 and 200 and char_length(name) <= 200
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  constraint skills_id_owner_id_key unique (id, owner_id)
);

create index skills_owner_id_idx on public.skills (owner_id);
-- One skill name per user, ignoring case. Also the lookup index for owner_id.
create unique index skills_owner_id_lower_name_key on public.skills (owner_id, lower(name));

create table public.stage_skills (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  stage_id uuid not null,
  skill_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stage_skills_stage_id_skill_id_key unique (stage_id, skill_id),
  constraint stage_skills_stage_fkey
    foreign key (stage_id, owner_id)
    references public.quest_stages (id, owner_id) on delete cascade,
  constraint stage_skills_skill_fkey
    foreign key (skill_id, owner_id)
    references public.skills (id, owner_id) on delete cascade
);

create index stage_skills_owner_id_idx on public.stage_skills (owner_id);
create index stage_skills_skill_id_owner_id_idx on public.stage_skills (skill_id, owner_id);

create trigger quest_stages_touch before update on public.quest_stages
  for each row execute function public.touch_revisioned_row();
create trigger stage_criteria_touch before update on public.stage_criteria
  for each row execute function public.touch_revisioned_row();
create trigger skills_touch before update on public.skills
  for each row execute function public.touch_revisioned_row();
create trigger stage_skills_touch before update on public.stage_skills
  for each row execute function public.touch_row();

-- Row-level security: owner only, for every operation. Supabase grants all
-- privileges (including truncate, which RLS does not cover) to the API roles by
-- default, so take them back and grant only what the owner needs.
do $$
declare
  t text;
begin
  foreach t in array array['quest_stages', 'stage_criteria', 'skills', 'stage_skills']
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from anon, authenticated', t);
    execute format(
      'grant select, insert, update, delete on table public.%I to authenticated', t);
    execute format(
      'create policy %I on public.%I for select to authenticated
         using (owner_id = (select auth.uid()))', t || '_select_own', t);
    execute format(
      'create policy %I on public.%I for insert to authenticated
         with check (owner_id = (select auth.uid()))', t || '_insert_own', t);
    execute format(
      'create policy %I on public.%I for update to authenticated
         using (owner_id = (select auth.uid()))
         with check (owner_id = (select auth.uid()))', t || '_update_own', t);
    execute format(
      'create policy %I on public.%I for delete to authenticated
         using (owner_id = (select auth.uid()))', t || '_delete_own', t);
  end loop;
end
$$;

-- What a screen shows for each stage: current, else completed, else available
-- (the user's own assessment), else later. security_invoker makes the view obey
-- the caller's row-level security instead of the view owner's.
create view public.quest_stage_display
with (security_invoker = true)
as
select
  s.id,
  s.owner_id,
  s.quest_id,
  s.title,
  s.purpose,
  s.position,
  s.pilot_suggestion,
  s.assessed_available,
  s.completed_at,
  s.created_at,
  s.updated_at,
  s.revision,
  case
    when q.current_stage_id = s.id then 'current'
    when s.completed_at is not null then 'completed'
    when s.assessed_available then 'available'
    else 'later'
  end as display_status
from public.quest_stages s
join public.quests q on q.id = s.quest_id and q.owner_id = s.owner_id;

revoke all on table public.quest_stage_display from anon, authenticated;
grant select on table public.quest_stage_display to authenticated;

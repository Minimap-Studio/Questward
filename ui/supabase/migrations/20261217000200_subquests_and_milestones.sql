-- Subquests, their dependencies and milestones (B002, slice 1).
-- A user has at most one active primary and one active secondary subquest
-- across all their quests. There is no slot or fractional-slot model.
-- Rollback: supabase/rollback/20261217000200_subquests_and_milestones.sql

create table public.subquests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  quest_id uuid not null,
  stage_id uuid not null,
  title text not null check (
    char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200
  ),
  outcome text not null check (
    char_length(btrim(outcome)) > 0 and char_length(outcome) <= 5000
  ),
  importance text check (importance in ('low', 'medium', 'high')),
  deadline date,
  effort text check (char_length(effort) <= 200),
  status text not null default 'backlog'
    check (status in ('backlog', 'active', 'paused', 'archived', 'completed')),
  active_role text check (active_role in ('primary', 'secondary')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  -- A role is set if and only if the subquest is active.
  constraint subquests_active_role_status_check
    check ((status = 'active') = (active_role is not null)),
  constraint subquests_id_owner_id_key unique (id, owner_id),
  constraint subquests_quest_fkey
    foreign key (quest_id, owner_id)
    references public.quests (id, owner_id) on delete cascade,
  -- The stage must belong to the same quest (and so to the same owner).
  constraint subquests_stage_fkey
    foreign key (stage_id, quest_id)
    references public.quest_stages (id, quest_id)
);

create index subquests_owner_id_idx on public.subquests (owner_id);
create index subquests_quest_id_owner_id_idx on public.subquests (quest_id, owner_id);
create index subquests_stage_id_quest_id_idx on public.subquests (stage_id, quest_id);
-- At most one active primary and one active secondary per user.
create unique index subquests_active_role_key
  on public.subquests (owner_id, active_role) where status = 'active';

-- Only direct self-reference is rejected here. Longer cycles are B004's job.
create table public.subquest_dependencies (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subquest_id uuid not null,
  depends_on_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint subquest_dependencies_no_self_check check (subquest_id <> depends_on_id),
  constraint subquest_dependencies_pair_key unique (subquest_id, depends_on_id),
  constraint subquest_dependencies_subquest_fkey
    foreign key (subquest_id, owner_id)
    references public.subquests (id, owner_id) on delete cascade,
  constraint subquest_dependencies_depends_on_fkey
    foreign key (depends_on_id, owner_id)
    references public.subquests (id, owner_id) on delete cascade
);

create index subquest_dependencies_owner_id_idx on public.subquest_dependencies (owner_id);
create index subquest_dependencies_depends_on_id_owner_id_idx
  on public.subquest_dependencies (depends_on_id, owner_id);

create table public.milestones (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  subquest_id uuid not null,
  title text not null check (
    char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200
  ),
  outcome text not null check (
    char_length(btrim(outcome)) > 0 and char_length(outcome) <= 5000
  ),
  position integer not null check (position >= 0),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  revision integer not null default 1 check (revision >= 1),
  constraint milestones_id_owner_id_key unique (id, owner_id),
  constraint milestones_subquest_fkey
    foreign key (subquest_id, owner_id)
    references public.subquests (id, owner_id) on delete cascade
);

create index milestones_owner_id_idx on public.milestones (owner_id);
create index milestones_subquest_id_owner_id_idx on public.milestones (subquest_id, owner_id);

create trigger subquests_touch before update on public.subquests
  for each row execute function public.touch_revisioned_row();
create trigger subquest_dependencies_touch before update on public.subquest_dependencies
  for each row execute function public.touch_row();
create trigger milestones_touch before update on public.milestones
  for each row execute function public.touch_revisioned_row();

-- Row-level security: owner only, for every operation. See the previous
-- migration for why privileges are revoked first.
do $$
declare
  t text;
begin
  foreach t in array array['subquests', 'subquest_dependencies', 'milestones']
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

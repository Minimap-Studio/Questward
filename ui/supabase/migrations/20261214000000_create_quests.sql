-- Private quests, readable and writable only by their owner.
-- Rollback: drop table public.quests;

create table public.quests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The second bound stops padding with spaces from getting past the first.
  title text not null check (
    char_length(btrim(title)) between 1 and 200 and char_length(title) <= 200
  ),
  created_at timestamptz not null default now()
);

create index quests_user_id_idx on public.quests (user_id);

alter table public.quests enable row level security;

-- Supabase grants every table privilege to these roles by default, including
-- truncate, which row-level security does not cover.
revoke all on table public.quests from anon, authenticated;
grant select, insert, update, delete on table public.quests to authenticated;

create policy "quests_select_own" on public.quests
  for select to authenticated
  using (user_id = (select auth.uid()));

create policy "quests_insert_own" on public.quests
  for insert to authenticated
  with check (user_id = (select auth.uid()));

create policy "quests_update_own" on public.quests
  for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create policy "quests_delete_own" on public.quests
  for delete to authenticated
  using (user_id = (select auth.uid()));

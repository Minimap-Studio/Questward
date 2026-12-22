-- Foundation for the quest progression model (B002, slice 1).
--   * shared row triggers: owner_id is immutable, created_at is kept,
--     updated_at advances, revision increments
--   * public.quests gets the common columns (owner_id, updated_at, revision)
--     and its quest fields. Stages arrive in the next migration.
-- Rollback: supabase/rollback/20261217000000_quest_foundation.sql

-- Runs as the caller (security invoker) with an empty search path. It takes no
-- user id: ownership comes from the row itself.
create function public.touch_row()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'owner_id cannot be changed' using errcode = '42501';
  end if;
  new.created_at := old.created_at;
  new.updated_at := clock_timestamp();
  return new;
end;
$$;

-- Same, for editable aggregates that carry a revision. The revision a client
-- sends is ignored: it always becomes the stored one plus one. Clients guard
-- against stale state with `update ... where id = $1 and revision = $2`.
create function public.touch_revisioned_row()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.owner_id is distinct from old.owner_id then
    raise exception 'owner_id cannot be changed' using errcode = '42501';
  end if;
  new.created_at := old.created_at;
  new.updated_at := clock_timestamp();
  new.revision := old.revision + 1;
  return new;
end;
$$;

-- B001 named the owner column user_id. Every table uses owner_id from here on.
alter table public.quests rename column user_id to owner_id;
alter table public.quests rename constraint quests_user_id_fkey to quests_owner_id_fkey;
alter index public.quests_user_id_idx rename to quests_owner_id_idx;

alter table public.quests
  add column purpose text
    constraint quests_purpose_check check (char_length(purpose) <= 5000),
  add column audience text
    constraint quests_audience_check check (char_length(audience) <= 5000),
  add column deadline date,
  add column status text not null default 'active'
    constraint quests_status_check
    check (status in ('active', 'paused', 'completed', 'archived')),
  add column updated_at timestamptz not null default now(),
  add column revision integer not null default 1
    constraint quests_revision_check check (revision >= 1),
  -- Children reference (id, owner_id) so a child can never belong to another
  -- user than its parent.
  add constraint quests_id_owner_id_key unique (id, owner_id);

create trigger quests_touch
  before update on public.quests
  for each row execute function public.touch_revisioned_row();

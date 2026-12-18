-- Undoes migrations/20261217000000_quest_foundation.sql.
-- Drops the quest fields added there (purpose, audience, deadline, status,
-- updated_at, revision): that data is lost. Titles and owners are kept.

drop trigger quests_touch on public.quests;

alter table public.quests
  drop constraint quests_id_owner_id_key,
  drop column purpose,
  drop column audience,
  drop column deadline,
  drop column status,
  drop column updated_at,
  drop column revision;

alter index public.quests_owner_id_idx rename to quests_user_id_idx;
alter table public.quests rename constraint quests_owner_id_fkey to quests_user_id_fkey;
alter table public.quests rename column owner_id to user_id;

drop function public.touch_revisioned_row();
drop function public.touch_row();

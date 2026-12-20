-- Undoes migrations/20261220000000_quest_stage_editor.sql. Deletes every
-- stage's capabilities, and archived stages become ordinary stages again (the
-- stages and everything pointing to them stay).

drop trigger quest_stages_guard_delete on public.quest_stages;
drop function public.guard_stage_delete();
drop function public.save_quest(uuid, jsonb);
drop function public.referenced_stage_ids(uuid);
drop function public.stage_is_referenced(uuid);

alter table public.quest_stages
  drop column capabilities,
  drop column archived_at;

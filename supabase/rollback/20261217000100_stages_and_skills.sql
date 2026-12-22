-- Undoes migrations/20261217000100_stages_and_skills.sql. Deletes every stage,
-- criterion, skill and stage-skill link, and each quest's current stage.

drop view public.quest_stage_display;

alter table public.quests
  drop constraint quests_current_stage_fkey,
  drop column current_stage_id;

drop table public.stage_skills;
drop table public.skills;
drop table public.stage_criteria;
drop table public.quest_stages;

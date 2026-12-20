-- Undoes migrations/20261221000000_progression_map.sql. Deletes every evidence
-- link and every stage's remaining questions.

create or replace function public.stage_is_referenced(p_stage_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.subquests where stage_id = p_stage_id);
$$;

drop table public.evidence_links;

alter table public.quest_stages drop column remaining_questions;

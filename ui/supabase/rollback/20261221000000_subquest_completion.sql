-- Undoes migrations/20261221000000_subquest_completion.sql. Deletes every
-- completion decision, and every subquest's completion time, evidence and
-- notes, and every milestone's evidence and notes. A completed subquest stays
-- `completed`, so it is not made pending again.

drop function public.complete_subquest(uuid, text, text, boolean, text, uuid[]);
drop function public.complete_milestone(uuid, text, text);
drop function public.add_milestone(uuid, text, text);
drop function public.create_subquest(uuid, text, text, text, date, text, jsonb);
drop function public.release_slot();

drop table public.subquest_decisions;

alter table public.milestones
  drop constraint milestones_subquest_id_position_key,
  drop column evidence,
  drop column notes;

alter table public.subquests
  drop constraint subquests_completed_at_status_check,
  drop column completed_at,
  drop column completion_evidence,
  drop column completion_notes;

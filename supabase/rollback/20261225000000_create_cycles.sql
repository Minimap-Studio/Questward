-- Undoes migrations/20261225000000_create_cycles.sql.
-- Deletes every cycle, commitment snapshot and cycle revision. Nothing else
-- (quests, subquests, active roles) is touched.

drop function public.start_cycle(text, date, text, integer, jsonb, boolean, uuid, text);
drop function public.get_current_cycle();
drop function public.cycle_json(uuid);
drop function public.cycle_plan(uuid);

drop table public.cycle_revisions;
drop table public.cycle_commitments;
drop table public.cycles;

drop function public.cycle_whole_minutes(jsonb);
drop function public.cycle_outcomes_ok(text[]);
drop function public.today_in(text);
drop function public.compute_review_date(text, date);

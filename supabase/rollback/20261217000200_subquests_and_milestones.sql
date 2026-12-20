-- Undoes migrations/20261217000200_subquests_and_milestones.sql. Deletes every
-- subquest, dependency and milestone.

drop table public.milestones;
drop table public.subquest_dependencies;
drop table public.subquests;

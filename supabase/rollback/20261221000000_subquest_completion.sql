-- Undoes migrations/20261221000000_subquest_completion.sql. Restores the direct
-- write grants and policies on subquests and milestones. Deletes every
-- completion decision, and every subquest's completion time, evidence and
-- notes, and every milestone's evidence and notes. A completed subquest stays
-- `completed`, so it is not made pending again.

-- Give clients back the direct write access B002 granted and this migration
-- removed: the grants and the owner-only insert, update and delete policies.
grant insert, update, delete on table public.subquests to authenticated;
grant insert, update, delete on table public.milestones to authenticated;

do $$
declare
  t text;
begin
  foreach t in array array['subquests', 'milestones']
  loop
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

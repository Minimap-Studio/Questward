-- Undoes migrations/20261226000000_routines.sql.
-- Deletes every routine, routine revision and routine practice entry (journal entries
-- that carry a routine). Other journal entries, cycles and commitments are kept.

drop function public.record_practice(uuid, uuid, text, timestamptz, integer, text);
drop function public.set_routine_status(uuid, integer, text);
drop function public.update_routine(
  uuid, integer, text, text, smallint[], integer, text, time, text
);
drop function public.create_routine(uuid, text, text, smallint[], integer, text, time, text);
drop function public.routine_check_time(time, text);
drop function public.routine_clean_weekdays(smallint[]);
drop function public.list_routines(uuid);
drop function public.routine_json(public.routines);

delete from public.journal_entries where routine_id is not null;

drop policy journal_entries_insert_own on public.journal_entries;
create policy journal_entries_insert_own on public.journal_entries for insert to authenticated
  with check (
    owner_id = (select auth.uid())
    and origin = 'manual'
    and entry_type not in ('decision', 'review')
  );

drop index public.journal_entries_routine_id_cycle_id_idx;
drop index public.journal_entries_routine_id_owner_id_idx;
alter table public.journal_entries
  drop constraint journal_entries_routine_cycle_fkey,
  drop constraint journal_entries_routine_fkey,
  drop constraint journal_entries_practice_shape;
alter table public.journal_entries
  drop column actual_minutes,
  drop column practice_kind,
  drop column cycle_id,
  drop column routine_id;

drop table public.routine_revisions;
drop table public.routines;
drop function public.routine_weekdays_ok(smallint[]);

alter table public.cycle_commitments
  drop constraint cycle_commitments_id_cycle_id_key,
  drop constraint cycle_commitments_id_owner_id_key;

-- Undoes migrations/20261227000000_journal_resume_point.sql.
-- Deletes every resume point. The resume notes stay on the journal entries that
-- carried them, and every journal entry (including those added by replacing a
-- resume note) is kept.

drop function public.list_journal(uuid, integer, text, text, uuid);
drop function public.clear_resume_note(uuid, bigint);
drop function public.replace_resume_note(uuid, text, bigint);
drop function public.lock_resume_point(uuid, uuid, bigint);
drop function public.get_resume_point(uuid);
drop function public.resume_point_json(uuid);

drop trigger journal_entries_resume_sync_update on public.journal_entries;
drop trigger journal_entries_resume_sync on public.journal_entries;
drop function public.journal_resume_sync();

drop table public.subquest_resume_points;
drop index public.journal_entries_quest_timeline_idx;

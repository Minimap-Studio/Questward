-- Undoes migrations/20261224000000_journal_entries.sql. Deletes every journal entry.

create or replace function public.stage_is_referenced(p_stage_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (select 1 from public.subquests where stage_id = p_stage_id)
      or exists (select 1 from public.evidence_links where stage_id = p_stage_id);
$$;

drop function public.create_journal_entry(
  uuid, uuid, text, timestamptz, text, uuid, uuid, uuid, text, text, text, text, text, text
);

drop table public.journal_entries;

drop function public.check_journal_entry_links();

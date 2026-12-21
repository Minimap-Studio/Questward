// Journal queries. The owner is never taken from a request: inserts leave
// owner_id to its default (auth.uid()), and row-level security scopes reads.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { CreateJournalEntryInput, EntryType, JournalEntry, WorkStatus } from "./schema";

type Client = SupabaseClient<Database>;
export type JournalRow = Database["public"]["Tables"]["journal_entries"]["Row"];

export const ENTRY_COLUMNS =
  "id,quest_id,stage_id,subquest_id,milestone_id,entry_type,origin,occurred_at,created_at,body,work_url,work_status,contribution,result,lesson,resume_note,routine_id,practice_kind,actual_minutes";

const iso = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
};

export const toJournalEntry = (row: JournalRow): JournalEntry => ({
  id: row.id,
  questId: row.quest_id,
  stageId: row.stage_id,
  subquestId: row.subquest_id,
  milestoneId: row.milestone_id,
  entryType: row.entry_type as EntryType,
  origin: row.origin as JournalEntry["origin"],
  occurredAt: iso(row.occurred_at),
  createdAt: iso(row.created_at),
  body: row.body,
  workUrl: row.work_url,
  workStatus: row.work_status as WorkStatus | null,
  contribution: row.contribution,
  result: row.result,
  lesson: row.lesson,
  resumeNote: row.resume_note,
  routineId: row.routine_id,
  practiceKind: row.practice_kind as JournalEntry["practiceKind"],
  actualMinutes: row.actual_minutes,
});

/** Saves an entry once per client request id. A repeat returns the first entry. */
export async function createJournalEntry(
  supabase: Client,
  input: CreateJournalEntryInput
): Promise<{ entry: JournalEntry; created: boolean }> {
  const { data, error } = await supabase.rpc("create_journal_entry", {
    p_client_request_id: input.clientRequestId,
    p_quest_id: input.questId,
    p_entry_type: input.entryType,
    p_occurred_at: input.occurredAt,
    p_body: input.body,
    p_stage_id: input.stageId,
    p_subquest_id: input.subquestId,
    p_milestone_id: input.milestoneId,
    p_work_url: input.workUrl,
    p_work_status: input.workStatus,
    p_contribution: input.contribution,
    p_result: input.result,
    p_lesson: input.lesson,
    p_resume_note: input.resumeNote,
  });
  if (error) throw error;

  const result = data as { entry: JournalRow; created: boolean } | null;
  if (!result?.entry) throw new Error("create_journal_entry returned nothing");
  return { entry: toJournalEntry(result.entry), created: result.created };
}

/** The user's newest entries by when they happened. */
export async function listRecentEntries(supabase: Client, userId: string, limit = 20) {
  const { data, error } = await supabase
    .from("journal_entries")
    .select(ENTRY_COLUMNS)
    .eq("owner_id", userId)
    .order("occurred_at", { ascending: false })
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) throw error;
  return ((data ?? []) as unknown as JournalRow[]).map(toJournalEntry);
}

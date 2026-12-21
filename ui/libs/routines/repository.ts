// Calls to the routine functions. None takes a user id: the functions read the owner
// from the session (`auth.uid()`), so a request cannot name another user.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { PracticeEntry, Routine, RoutinesList } from "./contract";
import type {
  CreateRoutineInput,
  PracticeInput,
  RoutineStatusInput,
  UpdateRoutineInput,
} from "./schema";

type Client = SupabaseClient<Database>;

/** The current cycle's routines by commitment, or those of one of the caller's cycles. */
export async function listRoutines(supabase: Client, cycleId?: string): Promise<RoutinesList> {
  const { data, error } = await supabase.rpc("list_routines", { p_cycle_id: cycleId ?? null });
  if (error) throw error;
  return data as unknown as RoutinesList;
}

export async function createRoutine(supabase: Client, input: CreateRoutineInput): Promise<Routine> {
  const { data, error } = await supabase.rpc("create_routine", {
    p_commitment_id: input.commitmentId,
    p_name: input.name,
    p_cue: input.cue,
    p_weekdays: input.weekdays,
    p_session_minutes: input.sessionMinutes,
    p_minimum_version: input.minimumVersion,
    p_start_time: input.startTime,
    p_timezone: input.timezone,
  });
  if (error) throw error;
  return data as unknown as Routine;
}

export async function updateRoutine(
  supabase: Client,
  routineId: string,
  input: UpdateRoutineInput
): Promise<Routine> {
  const { data, error } = await supabase.rpc("update_routine", {
    p_routine_id: routineId,
    p_expected_revision: input.revision,
    p_name: input.name,
    p_cue: input.cue,
    p_weekdays: input.weekdays,
    p_session_minutes: input.sessionMinutes,
    p_minimum_version: input.minimumVersion,
    p_start_time: input.startTime,
    p_timezone: input.timezone,
  });
  if (error) throw error;
  return data as unknown as Routine;
}

export async function setRoutineStatus(
  supabase: Client,
  routineId: string,
  input: RoutineStatusInput
): Promise<Routine> {
  const { data, error } = await supabase.rpc("set_routine_status", {
    p_routine_id: routineId,
    p_expected_revision: input.revision,
    p_status: input.status,
  });
  if (error) throw error;
  return data as unknown as Routine;
}

type PracticeRow = {
  id: string;
  routine_id: string;
  cycle_id: string;
  quest_id: string;
  subquest_id: string;
  practice_kind: PracticeEntry["practiceKind"];
  actual_minutes: number | null;
  occurred_at: string;
  body: string;
};

/** Records a practice once per client request id. A repeat returns the first entry. */
export async function recordPractice(
  supabase: Client,
  routineId: string,
  input: PracticeInput
): Promise<{ entry: PracticeEntry; created: boolean }> {
  const { data, error } = await supabase.rpc("record_practice", {
    p_client_request_id: input.clientRequestId,
    p_routine_id: routineId,
    p_kind: input.kind,
    p_occurred_at: input.occurredAt,
    p_actual_minutes: input.actualMinutes,
    p_notes: input.notes,
  });
  if (error) throw error;

  const result = data as { entry: PracticeRow; created: boolean } | null;
  if (!result?.entry) throw new Error("record_practice returned nothing");
  const row = result.entry;
  return {
    created: result.created,
    entry: {
      id: row.id,
      routineId: row.routine_id,
      cycleId: row.cycle_id,
      questId: row.quest_id,
      subquestId: row.subquest_id,
      practiceKind: row.practice_kind,
      actualMinutes: row.actual_minutes,
      occurredAt: new Date(row.occurred_at).toISOString(),
      body: row.body,
    },
  };
}

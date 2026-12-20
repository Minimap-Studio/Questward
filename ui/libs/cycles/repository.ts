// Calls to the cycle functions. None takes a user id: the functions read the owner
// from the session (`auth.uid()`), so a request cannot name another user.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { CurrentCycle } from "./contract";
import type { StartCycleInput } from "./schema";

type Client = SupabaseClient<Database>;

export async function getCurrentCycle(supabase: Client): Promise<CurrentCycle> {
  const { data, error } = await supabase.rpc("get_current_cycle");
  if (error) throw error;
  return data as unknown as CurrentCycle;
}

/** Starts a cycle, or replaces the current one, in one database transaction. */
export async function startCycle(supabase: Client, input: StartCycleInput): Promise<CurrentCycle> {
  const { data, error } = await supabase.rpc("start_cycle", {
    p_cadence: input.cadence,
    p_start_date: input.startDate,
    p_timezone: input.timezone,
    p_available_minutes: input.availableMinutes,
    p_commitments: input.commitments,
    p_acknowledge: input.acknowledgeOverCapacity,
    p_expected_current_cycle_id: input.expectedCurrentCycleId,
    p_replace_reason: input.replaceReason || null,
  });
  if (error) throw error;
  return data as unknown as CurrentCycle;
}

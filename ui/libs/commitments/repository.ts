// Calls to the commitment functions. None takes a user id: the functions read the
// owner from the session (`auth.uid()`), so a request cannot name another user.
// Each change is one database function, so it is one transaction.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type { ActivateInput, Commitments, ReleaseInput, ReplaceInput } from "./contract";

type Client = SupabaseClient<Database>;

async function run(call: PromiseLike<{ data: unknown; error: unknown }>): Promise<Commitments> {
  const { data, error } = await call;
  if (error) throw error;
  return data as Commitments;
}

export const getCommitments = (supabase: Client) => run(supabase.rpc("get_commitments"));

export const activate = (supabase: Client, input: ActivateInput) =>
  run(
    supabase.rpc("activate_subquest", {
      p_subquest_id: input.subquestId,
      p_role: input.role,
      p_revision: input.revision,
    })
  );

export const release = (supabase: Client, input: ReleaseInput) =>
  run(
    supabase.rpc("release_subquest", {
      p_subquest_id: input.subquestId,
      p_to: input.to,
      p_revision: input.revision,
      p_reason: input.reason || null,
    })
  );

export const replace = (supabase: Client, input: ReplaceInput) =>
  run(
    supabase.rpc("replace_subquest", {
      p_outgoing_id: input.outgoingId,
      p_incoming_id: input.incomingId,
      p_role: input.role,
      p_revision: input.revision,
      p_reason: input.reason || null,
    })
  );

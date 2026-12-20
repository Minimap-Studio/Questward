// Every query for subquests. Each function takes the user id that
// `supabase.auth.getUser()` returned, never one from a request, and filters by
// it; row-level security enforces the same rule underneath. Every route checks
// the whole ancestry (quest, stage, subquest, milestone) before it acts, so an
// id that belongs somewhere else is simply not found. Changes go through the
// database functions, so each one is a single transaction.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type {
  CompleteMilestoneInput,
  CompleteSubquestInput,
  CreateSubquestInput,
  Decision,
  Importance,
  Milestone,
  MilestoneInput,
  Subquest,
  SubquestDetail,
  SubquestSummary,
} from "./schema";

type Client = SupabaseClient<Database>;
type SubquestRow = Database["public"]["Tables"]["subquests"]["Row"];
type MilestoneRow = Database["public"]["Tables"]["milestones"]["Row"];

export type Ancestry = { questId: string; stageId: string };

const SUBQUEST_COLUMNS =
  "id,quest_id,stage_id,title,outcome,effort,deadline,importance,status,active_role,created_at,completed_at,completion_evidence,completion_notes";
const MILESTONE_COLUMNS =
  "id,subquest_id,title,outcome,position,completed_at,evidence,notes";

type MilestoneFields = Pick<
  MilestoneRow,
  "id" | "title" | "outcome" | "position" | "completed_at" | "evidence" | "notes"
>;

export const toSubquest = (row: SubquestRow): Subquest => ({
  id: row.id,
  questId: row.quest_id,
  stageId: row.stage_id,
  title: row.title,
  intendedOutcome: row.outcome,
  effort: row.effort,
  deadline: row.deadline,
  importance: row.importance as Importance | null,
  status: row.status as Subquest["status"],
  slot: row.active_role as Subquest["slot"],
  createdAt: row.created_at,
  completedAt: row.completed_at,
  completionEvidence: row.completion_evidence,
  completionNotes: row.completion_notes,
});

export const toMilestone = (row: MilestoneFields): Milestone => ({
  id: row.id,
  title: row.title,
  outcomeStatement: row.outcome,
  position: row.position,
  status: row.completed_at ? "completed" : "pending",
  completedAt: row.completed_at,
  evidence: row.evidence,
  notes: row.notes,
});

/** True if the stage is the user's and belongs to that quest. */
export async function stageExists(
  supabase: Client,
  userId: string,
  { questId, stageId }: Ancestry
): Promise<boolean> {
  const { data, error } = await supabase
    .from("quest_stages")
    .select("id")
    .eq("id", stageId)
    .eq("quest_id", questId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data !== null;
}

/** The subquest if it is the user's and sits in that stage of that quest. */
async function findSubquest(
  supabase: Client,
  userId: string,
  { questId, stageId }: Ancestry,
  subquestId: string
): Promise<SubquestRow | null> {
  const { data, error } = await supabase
    .from("subquests")
    .select(SUBQUEST_COLUMNS)
    .eq("id", subquestId)
    .eq("quest_id", questId)
    .eq("stage_id", stageId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data as SubquestRow | null;
}

export async function listSubquests(
  supabase: Client,
  userId: string,
  { questId, stageId }: Ancestry
): Promise<SubquestSummary[]> {
  const { data, error } = await supabase
    .from("subquests")
    .select(SUBQUEST_COLUMNS)
    .eq("quest_id", questId)
    .eq("stage_id", stageId)
    .eq("owner_id", userId)
    .order("created_at", { ascending: true });
  if (error) throw error;

  const rows = data as SubquestRow[];
  const { data: milestones, error: milestonesError } = await supabase
    .from("milestones")
    .select("subquest_id,completed_at")
    .in(
      "subquest_id",
      rows.map((row) => row.id)
    )
    .eq("owner_id", userId);
  if (milestonesError) throw milestonesError;

  return rows.map((row) => {
    const own = milestones.filter((m) => m.subquest_id === row.id);
    return {
      ...toSubquest(row),
      milestoneCount: own.length,
      completedMilestoneCount: own.filter((m) => m.completed_at).length,
    };
  });
}

/** The subquest with ordered milestones and its decision. Null if it is not found. */
export async function getSubquest(
  supabase: Client,
  userId: string,
  ancestry: Ancestry,
  subquestId: string
): Promise<SubquestDetail | null> {
  const row = await findSubquest(supabase, userId, ancestry, subquestId);
  if (!row) return null;

  const [milestonesResult, decisionResult] = await Promise.all([
    supabase
      .from("milestones")
      .select(MILESTONE_COLUMNS)
      .eq("subquest_id", subquestId)
      .eq("owner_id", userId)
      .order("position", { ascending: true }),
    supabase
      .from("subquest_decisions")
      .select("explanation,pending_milestone_ids,created_at")
      .eq("subquest_id", subquestId)
      .eq("owner_id", userId)
      .maybeSingle(),
  ]);
  if (milestonesResult.error) throw milestonesResult.error;
  if (decisionResult.error) throw decisionResult.error;

  const decision: Decision | null = decisionResult.data
    ? {
        explanation: decisionResult.data.explanation,
        pendingMilestoneIds: decisionResult.data.pending_milestone_ids,
        createdAt: decisionResult.data.created_at,
      }
    : null;

  return {
    subquest: toSubquest(row),
    milestones: milestonesResult.data.map(toMilestone),
    decision,
  };
}

/** Creates a backlog subquest. Null if the stage is not found under that quest. */
export async function createSubquest(
  supabase: Client,
  userId: string,
  ancestry: Ancestry,
  input: CreateSubquestInput
): Promise<SubquestDetail | null> {
  // The function resolves the quest from the stage; checking the pair first
  // makes a stage under the wrong quest a 404 instead of a quiet success.
  if (!(await stageExists(supabase, userId, ancestry))) return null;

  const { data: id, error } = await supabase.rpc("create_subquest", {
    p_stage_id: ancestry.stageId,
    p_title: input.title,
    p_outcome: input.intendedOutcome,
    p_effort: input.effort,
    p_deadline: input.deadline,
    p_importance: input.importance,
    p_milestones: input.milestones,
  });
  if (error) throw error;

  const created = await getSubquest(supabase, userId, ancestry, id);
  if (!created) throw new Error("Created subquest could not be read");
  return created;
}

/** Appends a milestone. Null if the subquest is not found under that stage. */
export async function addMilestone(
  supabase: Client,
  userId: string,
  ancestry: Ancestry,
  subquestId: string,
  input: MilestoneInput
): Promise<Milestone | null> {
  if (!(await findSubquest(supabase, userId, ancestry, subquestId))) return null;

  const { data, error } = await supabase.rpc("add_milestone", {
    p_subquest_id: subquestId,
    p_title: input.title,
    p_outcome: input.outcomeStatement,
  });
  if (error) throw error;
  return toMilestone(data);
}

/** Completes a milestone, or returns the first completion. Null if it is not found there. */
export async function completeMilestone(
  supabase: Client,
  userId: string,
  ancestry: Ancestry,
  subquestId: string,
  milestoneId: string,
  input: CompleteMilestoneInput
): Promise<Milestone | null> {
  if (!(await findSubquest(supabase, userId, ancestry, subquestId))) return null;

  const { data: own, error: ownError } = await supabase
    .from("milestones")
    .select("id")
    .eq("id", milestoneId)
    .eq("subquest_id", subquestId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (ownError) throw ownError;
  if (!own) return null;

  const { data, error } = await supabase.rpc("complete_milestone", {
    p_milestone_id: milestoneId,
    p_evidence: input.evidence || null,
    p_notes: input.notes || null,
  });
  if (error) throw error;
  return toMilestone(data);
}

/** What is still pending on a subquest, in order. */
export async function pendingMilestones(
  supabase: Client,
  userId: string,
  subquestId: string
): Promise<{ id: string; title: string }[]> {
  const { data, error } = await supabase
    .from("milestones")
    .select("id,title")
    .eq("subquest_id", subquestId)
    .eq("owner_id", userId)
    .is("completed_at", null)
    .order("position", { ascending: true });
  if (error) throw error;
  return data.map(({ id, title }) => ({ id, title }));
}

/**
 * Completes a subquest, or returns the stored result. Throws the database error
 * for pending milestones that were not confirmed, a changed pending list and so
 * on; see errors.ts. Null if it is not found under that stage.
 */
export async function completeSubquest(
  supabase: Client,
  userId: string,
  ancestry: Ancestry,
  subquestId: string,
  input: CompleteSubquestInput
): Promise<SubquestDetail | null> {
  if (!(await findSubquest(supabase, userId, ancestry, subquestId))) return null;

  const { error } = await supabase.rpc("complete_subquest", {
    p_subquest_id: subquestId,
    p_evidence: input.evidence || null,
    p_notes: input.notes || null,
    p_confirm_incomplete: input.confirmIncomplete ?? false,
    p_explanation: input.explanation || null,
    p_acknowledged_ids: input.acknowledgedPendingIds ?? null,
  });
  if (error) throw error;

  return getSubquest(supabase, userId, ancestry, subquestId);
}

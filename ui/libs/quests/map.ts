// The progression map's read model. Read-only: nothing here writes. Like
// repository.ts, every query filters by the session's user id and row-level
// security enforces the same rule underneath.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

type Client = SupabaseClient<Database>;

export type StageStatus = "current" | "completed" | "available" | "later";

export type MapStage = {
  id: string;
  name: string;
  status: StageStatus;
  purpose: string | null;
  capabilities: string | null;
  suggestedPilot: string | null;
  readinessCriteria: string[];
  remainingQuestions: string[];
  assessedAvailable: boolean;
  completedAt: string | null;
  evidence: Array<{ id: string; label: string; url: string | null }>;
};

export type QuestMap = {
  questId: string;
  title: string;
  stages: MapStage[];
};

/**
 * Current, else completed, else available to try, else later. Readiness and
 * completion stay separate facts: a completed stage that is current again keeps
 * its completion date. The status itself is never stored.
 */
export function deriveStageStatus(input: {
  isCurrent: boolean;
  completedAt: string | null;
  assessedAvailable: boolean;
}): StageStatus {
  if (input.isCurrent) return "current";
  if (input.completedAt) return "completed";
  if (input.assessedAvailable) return "available";
  return "later";
}

/** The quest's non-archived stages in saved order. Null if it is not the user's. */
export async function getQuestMap(
  supabase: Client,
  userId: string,
  questId: string
): Promise<QuestMap | null> {
  const { data: quest, error } = await supabase
    .from("quests")
    .select("id,title,current_stage_id")
    .eq("id", questId)
    .eq("owner_id", userId)
    .maybeSingle();
  if (error) throw error;
  if (!quest) return null;

  const { data: stageRows, error: stagesError } = await supabase
    .from("quest_stages")
    .select(
      "id,title,purpose,capabilities,pilot_suggestion,position,assessed_available,completed_at,remaining_questions"
    )
    .eq("quest_id", questId)
    .eq("owner_id", userId)
    .is("archived_at", null)
    .order("position", { ascending: true });
  if (stagesError) throw stagesError;

  if (stageRows.length === 0) return { questId: quest.id, title: quest.title, stages: [] };

  const stageIds = stageRows.map((stage) => stage.id);
  const [criteriaResult, skillLinksResult, stageEvidenceResult] = await Promise.all([
    supabase
      .from("stage_criteria")
      .select("stage_id,description,position")
      .in("stage_id", stageIds)
      .eq("owner_id", userId)
      .order("position", { ascending: true }),
    supabase
      .from("stage_skills")
      .select("stage_id,skill_id")
      .in("stage_id", stageIds)
      .eq("owner_id", userId),
    supabase
      .from("evidence_links")
      .select("id,label,url,stage_id,created_at")
      .in("stage_id", stageIds)
      .eq("owner_id", userId)
      .order("created_at", { ascending: true }),
  ]);
  if (criteriaResult.error) throw criteriaResult.error;
  if (skillLinksResult.error) throw skillLinksResult.error;
  if (stageEvidenceResult.error) throw stageEvidenceResult.error;

  const skillIds = [...new Set(skillLinksResult.data.map((link) => link.skill_id))];
  const skillEvidence =
    skillIds.length === 0
      ? []
      : await (async () => {
          const result = await supabase
            .from("evidence_links")
            .select("id,label,url,skill_id,created_at")
            .in("skill_id", skillIds)
            .eq("owner_id", userId)
            .order("created_at", { ascending: true });
          if (result.error) throw result.error;
          return result.data;
        })();

  const stages = stageRows.map((stage): MapStage => {
    // Evidence on the stage itself, then on its skills, each link once.
    const seen = new Set<string>();
    const evidence: MapStage["evidence"] = [];
    const add = (row: { id: string; label: string; url: string | null }) => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      evidence.push({ id: row.id, label: row.label, url: row.url });
    };
    stageEvidenceResult.data.filter((row) => row.stage_id === stage.id).forEach(add);
    const stageSkillIds = new Set(
      skillLinksResult.data.filter((link) => link.stage_id === stage.id).map((link) => link.skill_id)
    );
    skillEvidence.filter((row) => row.skill_id && stageSkillIds.has(row.skill_id)).forEach(add);

    return {
      id: stage.id,
      name: stage.title,
      status: deriveStageStatus({
        isCurrent: quest.current_stage_id === stage.id,
        completedAt: stage.completed_at,
        assessedAvailable: stage.assessed_available,
      }),
      purpose: stage.purpose,
      capabilities: stage.capabilities,
      suggestedPilot: stage.pilot_suggestion,
      readinessCriteria: criteriaResult.data
        .filter((criterion) => criterion.stage_id === stage.id)
        .map((criterion) => criterion.description),
      remainingQuestions: stage.remaining_questions ?? [],
      assessedAvailable: stage.assessed_available,
      completedAt: stage.completed_at,
      evidence,
    };
  });

  return { questId: quest.id, title: quest.title, stages };
}

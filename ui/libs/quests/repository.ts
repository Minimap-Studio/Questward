// Every query for the quest editor. Each function takes the user id that
// `supabase.auth.getUser()` returned, never one from a request, and filters by
// it; row-level security enforces the same rule underneath. Multi-row changes
// go through the save_quest function so they are one transaction.
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";
import type {
  CreateQuestInput,
  Quest,
  QuestSummary,
  SaveQuestInput,
  Skill,
  Stage,
} from "./schema";

type Client = SupabaseClient<Database>;

const QUEST_COLUMNS = "id,title,purpose,audience,deadline,revision,updated_at";

type QuestRow = Pick<
  Database["public"]["Tables"]["quests"]["Row"],
  "id" | "title" | "purpose" | "audience" | "deadline" | "revision" | "updated_at"
>;

const toQuest = (row: QuestRow): Quest => ({
  id: row.id,
  title: row.title,
  purpose: row.purpose,
  audience: row.audience,
  deadline: row.deadline,
  revision: row.revision,
  updatedAt: row.updated_at,
});

export async function listQuests(supabase: Client, userId: string): Promise<QuestSummary[]> {
  const { data, error } = await supabase
    .from("quests")
    .select("id,title,purpose,deadline,updated_at")
    .eq("owner_id", userId)
    .order("updated_at", { ascending: false });

  if (error) throw error;
  return data.map((row) => ({
    id: row.id,
    title: row.title,
    purpose: row.purpose,
    deadline: row.deadline,
    updatedAt: row.updated_at,
  }));
}

/** The quest and all its stages, archived ones included. Null if it is not the user's. */
export async function getQuest(
  supabase: Client,
  userId: string,
  questId: string
): Promise<{ quest: Quest; stages: Stage[] } | null> {
  const { data: questRow, error } = await supabase
    .from("quests")
    .select(QUEST_COLUMNS)
    .eq("id", questId)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) throw error;
  if (!questRow) return null;

  const { data: stageRows, error: stagesError } = await supabase
    .from("quest_stages")
    .select("id,title,purpose,capabilities,pilot_suggestion,position,archived_at")
    .eq("quest_id", questId)
    .eq("owner_id", userId)
    .order("position", { ascending: true });
  if (stagesError) throw stagesError;

  const stageIds = stageRows.map((stage) => stage.id);
  const [criteriaResult, linksResult, referencedResult] = await Promise.all([
    supabase
      .from("stage_criteria")
      .select("id,stage_id,description,position")
      .in("stage_id", stageIds)
      .eq("owner_id", userId)
      .order("position", { ascending: true }),
    supabase
      .from("stage_skills")
      .select("stage_id,skill_id")
      .in("stage_id", stageIds)
      .eq("owner_id", userId),
    supabase.rpc("referenced_stage_ids", { p_quest_id: questId }),
  ]);
  if (criteriaResult.error) throw criteriaResult.error;
  if (linksResult.error) throw linksResult.error;
  if (referencedResult.error) throw referencedResult.error;

  const referenced = new Set<string>(referencedResult.data);

  const stages = stageRows.map(
    (stage): Stage => ({
      id: stage.id,
      name: stage.title,
      purpose: stage.purpose,
      capabilities: stage.capabilities,
      suggestedPilot: stage.pilot_suggestion,
      position: stage.position,
      archivedAt: stage.archived_at,
      referenced: referenced.has(stage.id),
      criteria: criteriaResult.data
        .filter((criterion) => criterion.stage_id === stage.id)
        .map((criterion) => ({ id: criterion.id, text: criterion.description })),
      skillIds: linksResult.data
        .filter((link) => link.stage_id === stage.id)
        .map((link) => link.skill_id),
    })
  );

  return { quest: toQuest(questRow), stages };
}

// The save_quest payload is the validated request body as it is.

export async function createQuest(
  supabase: Client,
  userId: string,
  input: CreateQuestInput
): Promise<{ quest: Quest; stages: Stage[] }> {
  const { data: id, error } = await supabase.rpc("save_quest", {
    p_quest_id: null,
    p_payload: input,
  });
  if (error) throw error;

  const created = await getQuest(supabase, userId, id);
  if (!created) throw new Error("Created quest could not be read");
  return created;
}

/** Throws the database error for a missing quest, a stale revision and so on; see errors.ts. */
export async function saveQuest(
  supabase: Client,
  userId: string,
  questId: string,
  input: SaveQuestInput
): Promise<{ quest: Quest; stages: Stage[] }> {
  const { error } = await supabase.rpc("save_quest", {
    p_quest_id: questId,
    p_payload: input,
  });
  if (error) throw error;

  const saved = await getQuest(supabase, userId, questId);
  if (!saved) throw new Error("Saved quest could not be read");
  return saved;
}

export async function listSkills(supabase: Client, userId: string): Promise<Skill[]> {
  const { data, error } = await supabase
    .from("skills")
    .select("id,name")
    .eq("owner_id", userId)
    .order("name", { ascending: true });

  if (error) throw error;
  return data.map(({ id, name }) => ({ id, name }));
}

/** Adds a skill by name. A name the user already has (any case) returns that skill. */
export async function createSkill(
  supabase: Client,
  userId: string,
  name: string
): Promise<{ skill: Skill; created: boolean }> {
  const { data, error } = await supabase
    .from("skills")
    .insert({ name, owner_id: userId })
    .select("id,name")
    .single();

  if (!error) return { skill: { id: data.id, name: data.name }, created: true };
  if (error.code !== "23505") throw error;

  const existing = (await listSkills(supabase, userId)).find(
    (skill) => skill.name.toLowerCase() === name.toLowerCase()
  );
  if (!existing) throw error;
  return { skill: existing, created: false };
}

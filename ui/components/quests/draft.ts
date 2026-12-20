// The editor's working copy of a quest, and the pure functions around it: building
// the request, mapping error paths back to inputs, and reordering. React state
// holds a QuestDraft; nothing here touches the DOM or the network.
import type { Quest, Stage } from "@/libs/quests/schema";

export type CriterionDraft = { key: string; id?: string; text: string };

export type StageDraft = {
  key: string;
  // Present once the stage has been saved.
  id?: string;
  // Other records point at it: it can be archived, never deleted.
  referenced: boolean;
  name: string;
  purpose: string;
  capabilities: string;
  suggestedPilot: string;
  criteria: CriterionDraft[];
  skillIds: string[];
  // Confirmed in the dialog, applied when the quest is saved.
  pending?: "archive" | "delete";
};

export type QuestDraft = {
  title: string;
  purpose: string;
  audience: string;
  deadline: string;
  stages: StageDraft[];
};

let counter = 0;
export const newKey = () => `k${++counter}`;

export const blankStage = (): StageDraft => ({
  key: newKey(),
  referenced: false,
  name: "",
  purpose: "",
  capabilities: "",
  suggestedPilot: "",
  criteria: [],
  skillIds: [],
});

export const blankDraft = (): QuestDraft => ({
  title: "",
  purpose: "",
  audience: "",
  deadline: "",
  stages: [blankStage()],
});

/** The editable stages in order, and the archived ones to show read-only. */
export function draftFrom(quest: Quest, stages: Stage[]) {
  const onPath = stages.filter((stage) => !stage.archivedAt);
  const draft: QuestDraft = {
    title: quest.title,
    purpose: quest.purpose ?? "",
    audience: quest.audience ?? "",
    deadline: quest.deadline ?? "",
    stages: onPath.map((stage) => ({
      key: newKey(),
      id: stage.id,
      referenced: stage.referenced,
      name: stage.name,
      purpose: stage.purpose ?? "",
      capabilities: stage.capabilities ?? "",
      suggestedPilot: stage.suggestedPilot ?? "",
      criteria: stage.criteria.map((c) => ({ key: newKey(), id: c.id, text: c.text })),
      skillIds: stage.skillIds,
    })),
  };
  return {
    draft,
    revision: quest.revision,
    archived: stages.filter((stage) => stage.archivedAt),
  };
}

/** Which stages stay on the path once the pending removals are applied. */
export const remaining = (draft: QuestDraft) => draft.stages.filter((stage) => !stage.pending);

// What the request body is built from, and how to find a field again from the
// index in an error path ("stages.2.name").
export type Built = {
  body: Record<string, unknown>;
  stageKeys: string[];
  criterionKeys: string[][];
};

export function buildRequest(draft: QuestDraft, revision?: number): Built {
  const kept = remaining(draft);
  const body: Record<string, unknown> = {
    title: draft.title,
    purpose: draft.purpose,
    audience: draft.audience,
    deadline: draft.deadline,
    stages: kept.map((stage) => ({
      ...(stage.id ? { id: stage.id } : {}),
      name: stage.name,
      purpose: stage.purpose,
      capabilities: stage.capabilities,
      suggestedPilot: stage.suggestedPilot,
      criteria: stage.criteria.map((c) => ({ ...(c.id ? { id: c.id } : {}), text: c.text })),
      skillIds: stage.skillIds,
    })),
  };

  if (revision !== undefined) {
    const ids = (kind: "archive" | "delete") =>
      draft.stages.filter((s) => s.pending === kind && s.id).map((s) => s.id);
    body.revision = revision;
    body.archiveStageIds = ids("archive");
    body.deleteStageIds = ids("delete");
  }

  return {
    body,
    stageKeys: kept.map((stage) => stage.key),
    criterionKeys: kept.map((stage) => stage.criteria.map((c) => c.key)),
  };
}

export const ids = {
  title: "quest-title",
  purpose: "quest-purpose",
  audience: "quest-audience",
  deadline: "quest-deadline",
  stages: "stages",
  stage: (key: string, field: "name" | "purpose" | "capabilities" | "pilot" | "criteria") =>
    `stage-${key}-${field}`,
  criterion: (key: string) => `criterion-${key}`,
};

const STAGE_FIELD = {
  name: "name",
  purpose: "purpose",
  capabilities: "capabilities",
  suggestedPilot: "pilot",
  criteria: "criteria",
} as const;

export type FieldErrors = Record<string, string>;

/** Errors by the id of the input they belong to; `form` holds what has no input. */
export function errorsByInput(paths: Record<string, string>, built: Built): FieldErrors {
  const out: FieldErrors = {};
  const put = (id: string, message: string) => {
    if (!(id in out)) out[id] = message;
  };

  for (const [path, message] of Object.entries(paths)) {
    const [head, index, field, criterionIndex, criterionField] = path.split(".");

    if (head === "title" || head === "purpose" || head === "audience" || head === "deadline") {
      put(ids[head], message);
    } else if (head === "stages" && index === undefined) {
      put(ids.stages, message);
    } else if (head === "stages") {
      const stageKey = built.stageKeys[Number(index)];
      if (stageKey && field && field in STAGE_FIELD && criterionIndex === undefined) {
        put(ids.stage(stageKey, STAGE_FIELD[field as keyof typeof STAGE_FIELD]), message);
      } else if (stageKey && field === "criteria" && criterionField === "text") {
        const criterionKey = built.criterionKeys[Number(index)]?.[Number(criterionIndex)];
        put(criterionKey ? ids.criterion(criterionKey) : "form", message);
      } else {
        put("form", message);
      }
    } else {
      put("form", message);
    }
  }
  return out;
}

/** Moves a stage one place. Returns the same array when it cannot move. */
export function moveStage(stages: StageDraft[], key: string, by: -1 | 1): StageDraft[] {
  const from = stages.findIndex((stage) => stage.key === key);
  const to = from + by;
  if (from < 0 || to < 0 || to >= stages.length) return stages;
  const next = [...stages];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

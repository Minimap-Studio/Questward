// The subquest API's contract, shared by the route handlers and the forms so both
// enforce the same limits and report errors under the same paths ("milestones.1.title").
import { z } from "zod";
import { deadline, optional, required, uuid } from "@/libs/quests/schema";

export const LIMITS = {
  title: 120,
  text: 2000,
  milestones: 20,
} as const;

export const EFFORTS = ["small", "medium", "large"] as const;
export const IMPORTANCES = ["low", "medium", "high"] as const;

export const MESSAGES = {
  noMilestones: "Add at least one milestone.",
  tooManyMilestones: `Use ${LIMITS.milestones} milestones or fewer.`,
  explanation: "Explain why you are completing this subquest now.",
} as const;

// An empty choice means "not set".
const choice = <T extends readonly [string, ...string[]]>(values: T) =>
  z
    .union([z.enum(values), z.literal(""), z.null()])
    .optional()
    .transform((value) => value || null);

export const milestoneSchema = z
  .object({
    title: required(LIMITS.title),
    outcomeStatement: required(LIMITS.text),
  })
  .strict();

export const createSubquestSchema = z
  .object({
    title: required(LIMITS.title),
    intendedOutcome: required(LIMITS.text),
    effort: choice(EFFORTS),
    deadline,
    importance: choice(IMPORTANCES),
    milestones: z
      .array(milestoneSchema, {
        required_error: MESSAGES.noMilestones,
        invalid_type_error: MESSAGES.noMilestones,
      })
      .min(1, MESSAGES.noMilestones)
      .max(LIMITS.milestones, MESSAGES.tooManyMilestones),
  })
  .strict();

export const addMilestoneSchema = milestoneSchema;

export const completeMilestoneSchema = z
  .object({
    evidence: optional(LIMITS.text),
    notes: optional(LIMITS.text),
  })
  .strict();

export const completeSubquestSchema = z
  .object({
    evidence: optional(LIMITS.text),
    notes: optional(LIMITS.text),
    confirmIncomplete: z.boolean().optional(),
    explanation: optional(LIMITS.text),
    acknowledgedPendingIds: z.array(uuid).max(500).optional(),
  })
  .strict();

export const idSchema = uuid;

export type CreateSubquestInput = z.output<typeof createSubquestSchema>;
export type MilestoneInput = z.output<typeof milestoneSchema>;
export type CompleteMilestoneInput = z.output<typeof completeMilestoneSchema>;
export type CompleteSubquestInput = z.output<typeof completeSubquestSchema>;

// What the API returns.
export type Effort = (typeof EFFORTS)[number];
export type Importance = (typeof IMPORTANCES)[number];

export type Milestone = {
  id: string;
  title: string;
  outcomeStatement: string;
  position: number;
  status: "pending" | "completed";
  completedAt: string | null;
  evidence: string | null;
  notes: string | null;
};

export type Subquest = {
  id: string;
  questId: string;
  stageId: string;
  title: string;
  intendedOutcome: string;
  effort: string | null;
  deadline: string | null;
  importance: Importance | null;
  status: "backlog" | "active" | "paused" | "archived" | "completed";
  slot: "primary" | "secondary" | null;
  createdAt: string;
  completedAt: string | null;
  completionEvidence: string | null;
  completionNotes: string | null;
};

export type SubquestSummary = Subquest & {
  milestoneCount: number;
  completedMilestoneCount: number;
};

export type Decision = {
  explanation: string;
  pendingMilestoneIds: string[];
  createdAt: string;
};

export type SubquestDetail = {
  subquest: Subquest;
  milestones: Milestone[];
  decision: Decision | null;
};

export type ErrorCode =
  | "unauthorized"
  | "not_found"
  | "invalid"
  | "stale"
  | "completed"
  | "not_completable"
  | "stage_archived"
  | "incomplete_milestones"
  | "server_error";

export type ErrorResponse = {
  error: string;
  code: ErrorCode;
  fieldErrors?: Record<string, string>;
  // Only with `incomplete_milestones`: what is still pending, in order.
  pendingMilestones?: { id: string; title: string }[];
};

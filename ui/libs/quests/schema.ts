// The quest editor's contract, shared by the route handlers and the form so both
// enforce the same limits and report errors under the same paths ("stages.2.name").
import { z } from "zod";

export const LIMITS = {
  title: 120,
  stageName: 120,
  criterion: 500,
  text: 2000,
  stages: 20,
  criteria: 20,
} as const;

export const MESSAGES = {
  required: "This field is required.",
  noStages: "A quest needs at least one stage.",
  date: "Use a real date, like 2031-02-03.",
} as const;

const tooLong = (max: number) => `Use ${max} characters or fewer.`;

// Count characters as Postgres does, not UTF-16 units, and refuse what it cannot store.
const length = (value: string) => Array.from(value).length;
const storable = (value: string) => !/[\u0000\uD800-\uDFFF]/u.test(value);

export const required = (max: number) =>
  z
    .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.required })
    .trim()
    .min(1, MESSAGES.required)
    .refine((value) => length(value) <= max, tooLong(max))
    .refine(storable, "Remove characters that cannot be saved.");

// Optional text arrives as "" when left empty and is stored as null.
export const optional = (max: number) =>
  z
    .string({ invalid_type_error: "Enter text." })
    .trim()
    .refine((value) => length(value) <= max, tooLong(max))
    .refine(storable, "Remove characters that cannot be saved.")
    .nullish()
    .transform((value) => value ?? "");

export const uuid = z.string().uuid();

const isRealDate = (value: string) => {
  const [year, month, day] = value.split("-").map(Number);
  // Not Date.UTC, which reads the years 0 to 99 as 1900 to 1999.
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return (
    year >= 1 &&
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
};

// Any date, past or future. Empty means no deadline.
export const deadline = z
  .union([
    z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, MESSAGES.date)
      .refine(isRealDate, MESSAGES.date),
    z.literal(""),
    z.null(),
  ])
  .optional()
  .transform((value) => value || null);

export const criterionSchema = z
  .object({ id: uuid.optional(), text: required(LIMITS.criterion) })
  .strict();

export const stageSchema = z
  .object({
    id: uuid.optional(),
    name: required(LIMITS.stageName),
    purpose: optional(LIMITS.text),
    capabilities: optional(LIMITS.text),
    suggestedPilot: optional(LIMITS.text),
    criteria: z.array(criterionSchema).max(LIMITS.criteria).default([]),
    skillIds: z.array(uuid).default([]),
  })
  .strict();

const questFields = {
  title: required(LIMITS.title),
  purpose: required(LIMITS.text),
  audience: optional(LIMITS.text),
  deadline,
  stages: z
    .array(stageSchema, { required_error: MESSAGES.noStages })
    .min(1, MESSAGES.noStages)
    .max(LIMITS.stages, `Use ${LIMITS.stages} stages or fewer.`),
};

// A new quest: its stages are all new.
export const createQuestSchema = z
  .object(questFields)
  .strict()
  .superRefine((quest, ctx) => {
    quest.stages?.forEach((stage, index) => {
      if (stage.id) {
        ctx.addIssue({
          code: "custom",
          path: ["stages", index, "id"],
          message: "A new quest has no existing stages.",
        });
      }
    });
  });

// An edit: the revision the editor read, the stages that stay, and what leaves.
export const saveQuestSchema = z
  .object({
    ...questFields,
    revision: z.number().int().min(1),
    archiveStageIds: z.array(uuid).default([]),
    deleteStageIds: z.array(uuid).default([]),
  })
  .strict()
  .superRefine((quest, ctx) => {
    const seen = new Set<string>();
    const claim = (id: string | undefined, path: (string | number)[]) => {
      if (!id) return;
      if (seen.has(id)) {
        ctx.addIssue({ code: "custom", path, message: "Each stage can only be listed once." });
      }
      seen.add(id);
    };
    quest.stages?.forEach((stage, i) => claim(stage.id, ["stages", i, "id"]));
    quest.archiveStageIds?.forEach((id, i) => claim(id, ["archiveStageIds", i]));
    quest.deleteStageIds?.forEach((id, i) => claim(id, ["deleteStageIds", i]));
  });

export const createSkillSchema = z.object({ name: required(LIMITS.title) }).strict();

export const questIdSchema = uuid;

export type CreateQuestInput = z.output<typeof createQuestSchema>;
export type SaveQuestInput = z.output<typeof saveQuestSchema>;

// What the API returns.
export type QuestSummary = {
  id: string;
  title: string;
  purpose: string | null;
  deadline: string | null;
  updatedAt: string;
};

export type Quest = {
  id: string;
  title: string;
  purpose: string | null;
  audience: string | null;
  deadline: string | null;
  revision: number;
  updatedAt: string;
};

export type Stage = {
  id: string;
  name: string;
  purpose: string | null;
  capabilities: string | null;
  suggestedPilot: string | null;
  position: number;
  archivedAt: string | null;
  // True when other records point at it: it can be archived, never deleted.
  referenced: boolean;
  criteria: { id: string; text: string }[];
  skillIds: string[];
};

export type Skill = { id: string; name: string };

export type ErrorResponse = {
  error: string;
  code?: "stale" | "referenced";
  fieldErrors?: Record<string, string>;
};

/** One message per field, keyed by path ("stages.2.name"). The first one wins. */
export function fieldErrorsOf(error: z.ZodError): Record<string, string> {
  const out: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.join(".") || "form";
    if (!(key in out)) out[key] = issue.message;
  }
  return out;
}

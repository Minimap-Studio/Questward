// What the cycle API accepts. Unknown keys, such as a user id, are dropped: the
// owner is always the session user. Titles are not accepted at all; the database
// reads them from the subquest.
import { z } from "zod";
import { fieldErrorsOf, uuid } from "@/libs/quests/schema";
import { CADENCES, isCalendarDate } from "./dates";

export const LIMITS = {
  // Minutes in a week: no plan can use more.
  minutes: 10080,
  outcomes: 3,
  outcome: 500,
  reason: 500,
} as const;

const minutes = z.number().int().min(1).max(LIMITS.minutes);

// Trimmed, and not blank once trimmed.
const outcome = z
  .string()
  .trim()
  .min(1, "Write an outcome.")
  .max(LIMITS.outcome, `Keep it to ${LIMITS.outcome} characters.`);

export const ROLES = ["primary", "secondary"] as const;
export type Role = (typeof ROLES)[number];

export const commitmentSchema = z
  .object({
    role: z.enum(ROLES),
    subquestId: uuid,
    outcomes: z.array(outcome).min(1, "Add at least one outcome.").max(LIMITS.outcomes),
    allocationMinutes: minutes,
    routineMinutes: z.number().int().min(0).max(LIMITS.minutes).default(0),
  })
  .refine((c) => c.routineMinutes <= c.allocationMinutes, {
    path: ["routineMinutes"],
    message: "Routine minutes are part of the allocation, so they cannot be more than it.",
  });

export const startCycleSchema = z
  .object({
    cadence: z.enum(CADENCES),
    startDate: z.string().refine(isCalendarDate, "Use a real date, like 2027-01-31."),
    timezone: z.string().min(1).max(64),
    availableMinutes: minutes,
    commitments: z.array(commitmentSchema).min(1).max(2),
    acknowledgeOverCapacity: z.boolean().default(false),
    expectedCurrentCycleId: uuid.nullable(),
    replaceReason: z
      .string()
      .trim()
      .max(LIMITS.reason, `Keep it to ${LIMITS.reason} characters.`)
      .optional(),
  })
  .superRefine((value, ctx) => {
    const primaries = value.commitments.filter((c) => c.role === "primary").length;
    if (primaries !== 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["commitments"],
        message: "Choose exactly one primary project.",
      });
    }
    if (value.commitments.filter((c) => c.role === "secondary").length > 1) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["commitments"],
        message: "Choose at most one secondary project.",
      });
    }
    const ids = value.commitments.map((c) => c.subquestId);
    if (new Set(ids).size !== ids.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["commitments"],
        message: "The primary and secondary projects must be different.",
      });
    }
  });

export type StartCycleInput = z.output<typeof startCycleSchema>;
export type CommitmentInput = z.output<typeof commitmentSchema>;

/**
 * Minutes a plan needs per week. Each project's allocation counts once: its routine
 * minutes are already part of it, never added again.
 */
export const plannedMinutes = (commitments: { allocationMinutes?: number }[]) =>
  commitments.reduce((sum, c) => sum + (c.allocationMinutes ?? 0), 0);

export { fieldErrorsOf };

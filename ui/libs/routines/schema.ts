// What the routine API accepts, shared with the form so both enforce the same limits
// and name fields the same way. Unknown keys, a user id included, are dropped: the
// owner is always the session user. Free text is never logged.
import { z } from "zod";
import { fieldErrorsOf, uuid } from "@/libs/quests/schema";

export { fieldErrorsOf };

export const LIMITS = {
  name: 120,
  cue: 300,
  minimumVersion: 300,
  sessionMinutes: 1440, // a day
  notes: 2000,
  futureMinutes: 5,
} as const;

export const MESSAGES = {
  required: "This field is required.",
  weekdays: "Choose at least one day.",
  minutes: `Enter a whole number of minutes from 1 to ${LIMITS.sessionMinutes}.`,
  time: "Use a time like 07:30.",
  timezone: "Choose a time zone for the start time.",
  timezoneAlone: "Add a start time, or clear the time zone.",
  kind: "Choose Full session or Minimum version.",
  date: "Use a real date and time.",
  future: `Choose a time no more than ${LIMITS.futureMinutes} minutes from now.`,
  characters: "Remove characters that cannot be saved.",
} as const;

/** ISO weekdays: 1 is Monday, 7 is Sunday. */
export const WEEKDAYS = [
  { value: 1, short: "Mon", long: "Monday" },
  { value: 2, short: "Tue", long: "Tuesday" },
  { value: 3, short: "Wed", long: "Wednesday" },
  { value: 4, short: "Thu", long: "Thursday" },
  { value: 5, short: "Fri", long: "Friday" },
  { value: 6, short: "Sat", long: "Saturday" },
  { value: 7, short: "Sun", long: "Sunday" },
] as const;

const tooLong = (max: number) => `Use ${max} characters or fewer.`;
// Count characters as Postgres does, and refuse what it cannot store.
const length = (value: string) => Array.from(value).length;
const storable = (value: string) => !/[\u0000\uD800-\uDFFF]/u.test(value);

const requiredText = (max: number) =>
  z
    .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.required })
    .trim()
    .min(1, MESSAGES.required)
    .refine((v) => length(v) <= max, tooLong(max))
    .refine(storable, MESSAGES.characters);

const minutes = z
  .number({ required_error: MESSAGES.minutes, invalid_type_error: MESSAGES.minutes })
  .int(MESSAGES.minutes)
  .min(1, MESSAGES.minutes)
  .max(LIMITS.sessionMinutes, MESSAGES.minutes);

// Sorted and without repeats, as the database stores them.
const weekdays = z
  .array(z.number().int().min(1).max(7), { invalid_type_error: MESSAGES.weekdays })
  .min(1, MESSAGES.weekdays)
  .transform((days) => [...new Set(days)].sort((a, b) => a - b));

const startTime = z
  .union([z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, MESSAGES.time), z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);

const timezone = z
  .union([z.string().trim().min(1).max(64), z.literal(""), z.null()])
  .optional()
  .transform((v) => v || null);

const plan = {
  name: requiredText(LIMITS.name),
  cue: requiredText(LIMITS.cue),
  weekdays,
  sessionMinutes: minutes,
  minimumVersion: requiredText(LIMITS.minimumVersion),
  startTime,
  timezone,
};

// A start time and its zone go together, or neither is set.
const withTimeZone = <T extends { startTime: string | null; timezone: string | null }>(
  value: T,
  ctx: z.RefinementCtx
) => {
  if (value.startTime && !value.timezone) {
    ctx.addIssue({ code: "custom", path: ["timezone"], message: MESSAGES.timezone });
  }
  if (!value.startTime && value.timezone) {
    ctx.addIssue({ code: "custom", path: ["startTime"], message: MESSAGES.timezoneAlone });
  }
};

export const createRoutineSchema = z
  .object({ commitmentId: uuid, ...plan })
  .superRefine(withTimeZone);
export type CreateRoutineInput = z.infer<typeof createRoutineSchema>;

export const updateRoutineSchema = z
  .object({ revision: z.number().int().min(1), ...plan })
  .superRefine(withTimeZone);
export type UpdateRoutineInput = z.infer<typeof updateRoutineSchema>;

export const routineStatusSchema = z.object({
  revision: z.number().int().min(1),
  status: z.enum(["active", "paused"]),
});
export type RoutineStatusInput = z.infer<typeof routineStatusSchema>;

export const PRACTICE_KINDS = ["full", "minimum"] as const;
export type PracticeKind = (typeof PRACTICE_KINDS)[number];

export const practiceSchema = z.object({
  clientRequestId: uuid,
  kind: z.enum(PRACTICE_KINDS, {
    required_error: MESSAGES.kind,
    invalid_type_error: MESSAGES.kind,
  }),
  occurredAt: z
    .string({ required_error: MESSAGES.date, invalid_type_error: MESSAGES.date })
    .datetime({ offset: true, message: MESSAGES.date })
    .refine(
      (value) => new Date(value).getTime() <= Date.now() + LIMITS.futureMinutes * 60_000,
      MESSAGES.future
    ),
  // Only when the person has it. Missing is not zero.
  actualMinutes: minutes.nullish().transform((v) => v ?? null),
  notes: z
    .string({ invalid_type_error: MESSAGES.required })
    .trim()
    .refine((v) => length(v) <= LIMITS.notes, tooLong(LIMITS.notes))
    .refine(storable, MESSAGES.characters)
    .nullish()
    .transform((v) => v || null),
});
export type PracticeInput = z.infer<typeof practiceSchema>;

export const routineIdSchema = uuid;

// Planning arithmetic, the same rule as the database's generated column.

/** Planned minutes in a week: sessions a week times minutes a session. */
export const weeklyMinutes = (days: readonly number[], sessionMinutes: number) =>
  new Set(days).size * sessionMinutes;

/** "Mon, Wed, Fri" */
export function describeDays(days: readonly number[]): string {
  return WEEKDAYS.filter((d) => days.includes(d.value))
    .map((d) => d.short)
    .join(", ");
}

/** "3 days a week × 20 minutes = 60 minutes a week" */
export function describeFrequency(days: readonly number[], sessionMinutes: number): string {
  const count = new Set(days).size;
  const total = weeklyMinutes(days, sessionMinutes);
  return `${count} ${count === 1 ? "day" : "days"} a week × ${sessionMinutes} minutes = ${total} minutes a week`;
}

/** The warning when active routines plan more than the cycle set aside, else null. */
export function budgetWarning(plannedMinutes: number, routineMinutes: number): string | null {
  return plannedMinutes > routineMinutes
    ? `Your routines need ${plannedMinutes} minutes a week; your plan set aside ${routineMinutes}.`
    : null;
}

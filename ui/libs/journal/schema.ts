// The journal capture contract, shared by the route and the form so both enforce
// the same limits and name fields the same way. Free text is never logged.
import { z } from "zod";

export const LIMITS = {
  body: 2000,
  note: 1000, // contribution, result, lesson, resume note
  url: 2048,
  futureMinutes: 5,
} as const;

export const MESSAGES = {
  required: "This field is required.",
  invalid: "Check the highlighted fields.",
  date: "Use a real date and time.",
  future: `Choose a time no more than ${LIMITS.futureMinutes} minutes from now.`,
  url: "Use a link that starts with http:// or https://.",
  entryType: "Choose one of the listed types.",
  status: "Choose Draft or Published.",
  id: "Choose from your own list.",
  text: "Enter text.",
  characters: "Remove characters that cannot be saved.",
} as const;

const tooLong = (max: number) => `Use ${max} characters or fewer.`;

// Count characters as Postgres does, not UTF-16 units, and refuse what it cannot store.
const length = (value: string) => Array.from(value).length;
const storable = (value: string) => !/[\u0000\uD800-\uDFFF]/u.test(value);

/** Entry types a person can create by hand. decision and review are the app's. */
export const MANUAL_ENTRY_TYPES = [
  "practice",
  "artifact",
  "feedback",
  "reflection",
  "milestone",
] as const;
export type ManualEntryType = (typeof MANUAL_ENTRY_TYPES)[number];
export type EntryType = ManualEntryType | "decision" | "review";

export const ENTRY_TYPE_LABELS: Record<EntryType, string> = {
  practice: "Practice",
  artifact: "Artifact",
  feedback: "Feedback",
  reflection: "Reflection / discovery",
  milestone: "Milestone",
  decision: "Decision",
  review: "Review",
};

export const WORK_STATUSES = ["draft", "published"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];

const text = (max: number, requiredMessage?: string) => {
  const base = z
    .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.text })
    .trim()
    .refine((value) => length(value) <= max, tooLong(max))
    .refine(storable, MESSAGES.characters);
  return requiredMessage ? base.refine((value) => value.length > 0, requiredMessage) : base;
};

const optionalText = (max: number) =>
  text(max)
    .nullish()
    .transform((value) => value || null);

const optionalId = z
  .union([z.string().uuid(MESSAGES.id), z.literal(""), z.null()])
  .optional()
  .transform((value) => value || null);

export function isWebUrl(value: string): boolean {
  if (/\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== "";
  } catch {
    return false;
  }
}

const workUrl = text(LIMITS.url)
  .nullish()
  .transform((value) => value || null)
  .refine((value) => value === null || isWebUrl(value), MESSAGES.url);

// ISO 8601 with a UTC offset, as the form sends it.
const ISO_WITH_OFFSET =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

const occurredAt = z
  .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.date })
  .trim()
  .min(1, MESSAGES.required)
  .refine((value) => ISO_WITH_OFFSET.test(value) && !Number.isNaN(Date.parse(value)), MESSAGES.date)
  .refine(
    (value) =>
      Number.isNaN(Date.parse(value)) ||
      Date.parse(value) <= Date.now() + LIMITS.futureMinutes * 60_000,
    MESSAGES.future
  )
  .transform((value) => new Date(value).toISOString());

// Unknown keys (an owner or author id, say) are stripped: the owner is the session.
export const createJournalEntrySchema = z.object({
  clientRequestId: z
    .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.invalid })
    .uuid(MESSAGES.invalid),
  questId: z
    .string({ required_error: MESSAGES.required, invalid_type_error: MESSAGES.id })
    .min(1, MESSAGES.required)
    .uuid(MESSAGES.id),
  entryType: z.enum(MANUAL_ENTRY_TYPES, {
    errorMap: (_issue, ctx) => ({
      message: ctx.data === undefined || ctx.data === "" ? MESSAGES.required : MESSAGES.entryType,
    }),
  }),
  occurredAt,
  body: text(LIMITS.body, MESSAGES.required),
  stageId: optionalId,
  subquestId: optionalId,
  milestoneId: optionalId,
  workUrl,
  workStatus: z
    .union([z.enum(WORK_STATUSES, { errorMap: () => ({ message: MESSAGES.status }) }), z.literal(""), z.null()])
    .optional()
    .transform((value) => value || null),
  contribution: optionalText(LIMITS.note),
  result: optionalText(LIMITS.note),
  lesson: optionalText(LIMITS.note),
  resumeNote: optionalText(LIMITS.note),
});

export type CreateJournalEntryInput = z.output<typeof createJournalEntrySchema>;

/** What a form holds before it is sent: strings, and "" for "not set". */
export type JournalEntryRequest = {
  clientRequestId: string;
  questId: string;
  entryType: string;
  occurredAt: string;
  body: string;
  stageId?: string;
  subquestId?: string;
  milestoneId?: string;
  workUrl?: string;
  workStatus?: string;
  contribution?: string;
  result?: string;
  lesson?: string;
  resumeNote?: string;
};

export type JournalEntry = {
  id: string;
  questId: string;
  stageId: string | null;
  subquestId: string | null;
  milestoneId: string | null;
  entryType: EntryType;
  origin: "manual" | "system";
  occurredAt: string;
  createdAt: string;
  body: string;
  workUrl: string | null;
  workStatus: WorkStatus | null;
  contribution: string | null;
  result: string | null;
  lesson: string | null;
  resumeNote: string | null;
  // Set together, only on practice recorded against a routine (B010).
  routineId: string | null;
  practiceKind: "full" | "minimum" | null;
  actualMinutes: number | null;
};

export type JournalEntryResponse = { entry: JournalEntry };

/** `fields` maps a request field name to its message. */
export type JournalErrorResponse = {
  error: string;
  code?: string;
  fields?: Record<string, string>;
};

/** One message per field: the first problem found at each top-level key. */
export function fieldsOf(error: z.ZodError): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? "form");
    if (!(key in fields)) fields[key] = issue.message;
  }
  return fields;
}

/** The label every entry carries: it is the user's own word, never checked. */
export function selfReportLabel(entry: Pick<JournalEntry, "workUrl">): string {
  return entry.workUrl ? "Self-reported · link attached (not checked)" : "Self-reported";
}

/** "2026-12-20T16:05" (a datetime-local value, in the browser's zone) to ISO with offset. */
export function toOffsetIso(local: string): string {
  const date = new Date(local);
  if (Number.isNaN(date.getTime())) return local;
  const pad = (n: number) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return (
    `${local.length === 16 ? `${local}:00` : local}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

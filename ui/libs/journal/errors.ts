// Turns what Postgres raised into the API's answers. The journal trigger raises
// two custom SQLSTATEs with fixed messages and the field name in `hint`:
//   QW404  missing or not the caller's (one code, so existence is not leaked)
//   QW400  exists, but is under another quest or parent
// Nothing the database says is passed on: its messages can quote user content.
import type { NextResponse } from "next/server";
import { privateJson } from "@/libs/private-route";
import { MESSAGES, type JournalErrorResponse } from "./schema";

type DbError = { code?: string; hint?: string };

export const COPY = {
  notFound: "Not found. Check the quest, stage, subquest and milestone you chose.",
  mismatch: {
    questId: "This quest does not match your other choices.",
    stageId: "This stage is not part of the chosen quest.",
    subquestId: "This subquest is not part of the chosen quest and stage.",
    milestoneId: "This milestone is not part of the chosen quest, stage and subquest.",
  },
} as const;

const FIELDS = new Set(["questId", "stageId", "subquestId", "milestoneId"]);

export function mapDbError(error: unknown): { status: number; body: JournalErrorResponse } | null {
  const { code, hint } = (error ?? {}) as DbError;
  const field = hint && FIELDS.has(hint) ? (hint as keyof typeof COPY.mismatch) : undefined;

  if (code === "QW404") {
    return { status: 404, body: { error: COPY.notFound } };
  }
  if (code === "QW400") {
    const key = field ?? "questId";
    return {
      status: 400,
      body: { error: MESSAGES.invalid, fields: { [key]: COPY.mismatch[key] } },
    };
  }
  // Check violations, and bad values (class 22: dates, uuids, text encoding).
  if (code === "23514" || code === "23502" || code?.startsWith("22")) {
    return { status: 400, body: { error: MESSAGES.invalid } };
  }
  return null;
}

/** Runs a handler body and answers the errors above; anything else is rethrown. */
export async function answeringDbErrors(run: () => Promise<NextResponse>) {
  try {
    return await run();
  } catch (e) {
    const mapped = mapDbError(e);
    if (!mapped) throw e;
    return privateJson(mapped.body, mapped.status);
  }
}

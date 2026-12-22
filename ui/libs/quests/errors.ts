// Turns what Postgres raised into the API's answers. save_quest raises fixed
// messages (see the migration); constraint violations carry standard SQLSTATEs.
// Nothing the database says is passed on: its messages can quote user content.
import type { NextResponse } from "next/server";
import { privateJson } from "@/libs/private-route";
import type { ErrorResponse } from "./schema";

type DbError = { code?: string; message?: string };

const NOT_FOUND = new Set([
  "quest_not_found",
  "stage_not_found",
  "criterion_not_found",
  "skill_not_found",
]);

export const COPY = {
  notFound: "Quest not found.",
  stale:
    "This quest changed somewhere else. Your edits are still here and have not been saved.",
  stage: "This stage has recorded work. Archive it to keep that history.",
  criterion: "This criterion has recorded work, so it cannot be removed.",
  invalid: "Check the highlighted fields.",
} as const;

export function mapDbError(error: unknown): { status: number; body: ErrorResponse } | null {
  const { code, message } = (error ?? {}) as DbError;

  if (message && NOT_FOUND.has(message)) {
    return { status: 404, body: { error: COPY.notFound } };
  }
  if (message === "stale_revision") {
    return { status: 409, body: { error: COPY.stale, code: "stale" } };
  }
  if (message === "invalid_payload") {
    return { status: 400, body: { error: COPY.invalid } };
  }
  // 23503: the guard on stage deletes, or a foreign key without an action.
  // 23001: a foreign key declared `on delete restrict`.
  if (code === "23503" || code === "23001") {
    return {
      status: 409,
      body: {
        error: message === "stage_referenced" ? COPY.stage : COPY.criterion,
        code: "referenced",
      },
    };
  }
  // Check violations, and bad values (class 22: dates, uuids, text encoding).
  if (code === "23514" || code === "23502" || code?.startsWith("22")) {
    return { status: 400, body: { error: COPY.invalid } };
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

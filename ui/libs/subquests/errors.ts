// Turns what the subquest functions raise into the API's answers. They raise
// fixed messages (see the migration) with the SQLSTATEs P0002, P0409 and P0400;
// constraint violations carry standard ones. Nothing the database says is passed
// on: its messages can quote user content.
import type { NextResponse } from "next/server";
import { privateJson } from "@/libs/private-route";
import type { ErrorCode, ErrorResponse } from "./schema";

type DbError = { code?: string; message?: string };

export const COPY = {
  notFound: "Not found.",
  invalid: "Check the highlighted fields.",
  stale: "This subquest changed somewhere else. Your input is still here and has not been saved.",
  completed: "This subquest is completed and can no longer change.",
  notCompletable: "This subquest cannot be completed in its current state.",
  stageArchived: "This stage is archived, so it takes no new subquests.",
  incomplete: "Some milestones are not complete.",
  explanation: "Explain why you are completing this subquest now.",
} as const;

export const body = (
  code: ErrorCode,
  error: string,
  extra: Partial<ErrorResponse> = {}
): ErrorResponse => ({ error, code, ...extra });

// Someone else's resource, a missing one, mismatched ancestry and a malformed
// id all get the same answer, so ids cannot be probed.
export const notFound = () => privateJson(body("not_found", COPY.notFound), 404);

const NOT_FOUND = new Set(["subquest_not_found", "milestone_not_found", "stage_not_found"]);

export function mapDbError(error: unknown): { status: number; body: ErrorResponse } | null {
  const { code, message } = (error ?? {}) as DbError;

  if (message && NOT_FOUND.has(message)) {
    return { status: 404, body: body("not_found", COPY.notFound) };
  }
  switch (message) {
    case "subquest_completed":
      return { status: 409, body: body("completed", COPY.completed) };
    case "subquest_not_completable":
      return { status: 409, body: body("not_completable", COPY.notCompletable) };
    case "stage_archived":
      return { status: 409, body: body("stage_archived", COPY.stageArchived) };
    case "pending_changed":
      return { status: 409, body: body("stale", COPY.stale) };
    case "incomplete_milestones":
      return { status: 409, body: body("incomplete_milestones", COPY.incomplete) };
    case "explanation_required":
      return {
        status: 400,
        body: body("invalid", COPY.invalid, { fieldErrors: { explanation: COPY.explanation } }),
      };
    case "invalid_payload":
      return { status: 400, body: body("invalid", COPY.invalid) };
  }

  if (code === "P0002" || code === "23503") {
    // 23503: a reference to something that is not there, or not the user's.
    return { status: 404, body: body("not_found", COPY.notFound) };
  }
  // 23505: two writers took the same milestone position.
  if (code === "P0409" || code === "23505") {
    return { status: 409, body: body("stale", COPY.stale) };
  }
  // Check violations, and bad values (class 22: dates, uuids, text encoding).
  if (code === "P0400" || code === "23514" || code === "23502" || code?.startsWith("22")) {
    return { status: 400, body: body("invalid", COPY.invalid) };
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

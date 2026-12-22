// Shared by the history and resume-note routes (B012): one error shape and the one
// place where the database's SQLSTATEs become HTTP answers. Nothing the database says
// is passed on, and entry or note text is never logged.
//
//   QW404 not found (missing or not the caller's)   QW002 stale resume-note version
//   QW400, class 22, 23514 invalid input
import type { NextRequest, NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";
import { privateJson } from "@/libs/private-route";
import { fieldErrorsOf } from "@/libs/quests/schema";

export type HistoryErrorCode = "unauthorized" | "invalid" | "not_found" | "stale" | "server_error";

export type HistoryError = {
  error: string;
  code: HistoryErrorCode;
  fieldErrors?: Record<string, string>;
};

export const COPY = {
  notFound: "Not found.",
  invalid: "Check the request.",
  stale: "The resume note changed since you opened it. Reload the current note to continue.",
} as const;

export const errorBody = (
  code: HistoryErrorCode,
  error: string,
  extra: Partial<HistoryError> = {}
): HistoryError => ({ error, code, ...extra });

/** Someone else's record, a missing one and a malformed id all get this answer. */
export const notFound = () => privateJson(errorBody("not_found", COPY.notFound), 404);

export function mapDbError(error: unknown): { status: number; body: HistoryError } | null {
  const { code } = (error ?? {}) as { code?: string };
  if (code === "QW404") return { status: 404, body: errorBody("not_found", COPY.notFound) };
  if (code === "QW002") return { status: 409, body: errorBody("stale", COPY.stale) };
  if (code === "QW400" || code === "23514" || code === "23502" || code?.startsWith("22")) {
    return { status: 400, body: errorBody("invalid", COPY.invalid) };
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

export async function parseBody<S extends ZodTypeAny>(
  req: NextRequest,
  schema: S
): Promise<{ data: z.output<S> } | { response: NextResponse }> {
  let json: unknown;
  try {
    json = await req.json();
  } catch {
    return { response: privateJson(errorBody("invalid", "Invalid JSON"), 400) };
  }
  const parsed = schema.safeParse(json);
  if (!parsed.success) {
    return {
      response: privateJson(
        errorBody("invalid", COPY.invalid, { fieldErrors: fieldErrorsOf(parsed.error) }),
        400
      ),
    };
  }
  return { data: parsed.data };
}

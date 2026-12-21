// Shared by the routine route handlers: body parsing, id checks and database errors
// answered in the routine contract's `{ error, code }` shape.
import type { NextRequest, NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";
import { privateJson } from "@/libs/private-route";
import { COPY, errorBody, mapDbError } from "./contract";
import { fieldErrorsOf, routineIdSchema } from "./schema";

/** Someone else's routine, a missing one and a malformed id all get this answer. */
export const notFound = () => privateJson(errorBody("not_found", COPY.notFound), 404);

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

export const parseRoutineId = (value: string) => routineIdSchema.safeParse(value);

/** Runs a handler body and answers the database errors we know; others are rethrown. */
export async function answeringDbErrors(run: () => Promise<NextResponse>) {
  try {
    return await run();
  } catch (e) {
    const mapped = mapDbError(e);
    if (!mapped) throw e;
    return privateJson(mapped.body, mapped.status);
  }
}

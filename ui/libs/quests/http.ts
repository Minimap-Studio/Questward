import type { NextRequest, NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";
import { privateJson } from "@/libs/private-route";
import { COPY } from "./errors";
import { fieldErrorsOf } from "./schema";

/** Parses a JSON body against a schema, or answers 400 with a message per field. */
export async function parseBody<S extends ZodTypeAny>(
  req: NextRequest,
  schema: S
): Promise<{ data: z.output<S> } | { response: NextResponse }> {
  let body: unknown;

  try {
    body = await req.json();
  } catch {
    return { response: privateJson({ error: "Invalid JSON" }, 400) };
  }

  const parsed = schema.safeParse(body);

  if (!parsed.success) {
    return {
      response: privateJson(
        { error: COPY.invalid, fieldErrors: fieldErrorsOf(parsed.error) },
        400
      ),
    };
  }

  return { data: parsed.data };
}

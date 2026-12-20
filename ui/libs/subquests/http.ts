import type { NextRequest, NextResponse } from "next/server";
import type { ZodTypeAny, z } from "zod";
import { fieldErrorsOf } from "@/libs/quests/schema";
import { privateJson } from "@/libs/private-route";
import { body, COPY, notFound } from "./errors";
import { idSchema } from "./schema";

/** Parses a JSON body against a schema, or answers 400 with a message per field. */
export async function parseBody<S extends ZodTypeAny>(
  req: NextRequest,
  schema: S
): Promise<{ data: z.output<S> } | { response: NextResponse }> {
  let json: unknown;

  try {
    json = await req.json();
  } catch {
    return { response: privateJson(body("invalid", "Invalid JSON"), 400) };
  }

  const parsed = schema.safeParse(json);

  if (!parsed.success) {
    return {
      response: privateJson(
        body("invalid", COPY.invalid, { fieldErrors: fieldErrorsOf(parsed.error) }),
        400
      ),
    };
  }

  return { data: parsed.data };
}

/** Every id in a route, or a 404: a malformed id is the same as a missing one. */
export function parseIds<K extends string>(
  params: Record<K, string>
): { ids: Record<K, string> } | { response: NextResponse } {
  const ids = {} as Record<K, string>;
  for (const key of Object.keys(params) as K[]) {
    const parsed = idSchema.safeParse(params[key]);
    if (!parsed.success) return { response: notFound() };
    ids[key] = parsed.data;
  }
  return { ids };
}

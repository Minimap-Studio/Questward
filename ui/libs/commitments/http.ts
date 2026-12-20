// What every commitments route does around its change: sign-in, body parsing,
// the status mapping, and the current commitments on a 409.
import type { NextRequest, NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { ZodTypeAny, z } from "zod";
import { privateJson, withUser } from "@/libs/private-route";
import type { Database } from "@/types/database";
import { COPY, errorBody, fieldErrorsOf, mapDbError, type Commitments } from "./contract";
import { getCommitments } from "./repository";

type Client = SupabaseClient<Database>;

/**
 * A POST that changes commitments. `change` returns the new commitments; a
 * database error becomes its status, and a 409 carries the caller's commitments.
 */
export function commitmentChange<S extends ZodTypeAny>(
  req: NextRequest,
  schema: S,
  change: (supabase: Client, input: z.output<S>) => Promise<Commitments>
): Promise<NextResponse> {
  return withUser(async (supabase) => {
    let json: unknown;
    try {
      json = await req.json();
    } catch {
      return privateJson(errorBody("invalid", "Invalid JSON"), 400);
    }

    const parsed = schema.safeParse(json);
    if (!parsed.success) {
      return privateJson(
        errorBody("invalid", COPY.invalid, { fieldErrors: fieldErrorsOf(parsed.error) }),
        400
      );
    }

    try {
      return privateJson(await change(supabase, parsed.data));
    } catch (e) {
      const mapped = mapDbError(e);
      if (!mapped) throw e;

      if (mapped.status === 409) {
        // The change was rolled back; show what is true now.
        try {
          mapped.body.commitments = await getCommitments(supabase);
        } catch {
          // The 409 still stands without them.
        }
      }
      return privateJson(mapped.body, mapped.status);
    }
  });
}

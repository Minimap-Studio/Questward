import type { NextRequest } from "next/server";
import { COPY, errorBody, mapDbError } from "@/libs/cycles/contract";
import { startCycle } from "@/libs/cycles/repository";
import { fieldErrorsOf, startCycleSchema } from "@/libs/cycles/schema";
import { privateJson, withUser } from "@/libs/private-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Starts a cycle, or replaces the current one when `expectedCurrentCycleId` names it
// and `replaceReason` says why. 201 with the new cycle. 409 when the current cycle
// is not the one the caller saw, a project no longer holds its role, a concurrent
// start won, or the plan is over capacity and not acknowledged. Nothing changes then.
// Outcomes and reasons are never logged.
export async function POST(req: NextRequest) {
  return withUser(async (supabase) => {
    let json: unknown;
    try {
      json = await req.json();
    } catch {
      return privateJson(errorBody("invalid_input", "Invalid JSON"), 400);
    }

    const parsed = startCycleSchema.safeParse(json);
    if (!parsed.success) {
      return privateJson(
        errorBody("invalid_input", COPY.invalid, { fieldErrors: fieldErrorsOf(parsed.error) }),
        400
      );
    }

    try {
      return privateJson(await startCycle(supabase, parsed.data), 201);
    } catch (e) {
      const mapped = mapDbError(e);
      if (!mapped) throw e;
      return privateJson(mapped.body, mapped.status);
    }
  });
}

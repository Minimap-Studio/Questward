import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound, parseBody } from "@/libs/routines/http";
import { createRoutine, listRoutines } from "@/libs/routines/repository";
import { createRoutineSchema, routineIdSchema } from "@/libs/routines/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The current cycle's routines by commitment, with each commitment's planned weekly
// minutes next to what the cycle set aside. `?cycleId=` reads one of the caller's
// own earlier cycles. Another user's cycle, a missing one and a malformed id are the
// same 404.
export async function GET(req: NextRequest) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const cycleId = req.nextUrl.searchParams.get("cycleId");
      if (cycleId !== null && !routineIdSchema.safeParse(cycleId).success) return notFound();
      return privateJson(await listRoutines(supabase, cycleId ?? undefined));
    })
  );
}

// Adds a routine to one of the current cycle's commitments. 201 with the routine.
// Going over the routine minutes the cycle set aside is allowed: the list says so.
// Names, cues and notes are never logged.
export async function POST(req: NextRequest) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const body = await parseBody(req, createRoutineSchema);
      if ("response" in body) return body.response;
      return privateJson(await createRoutine(supabase, body.data), 201);
    })
  );
}

import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound, parseBody, parseRoutineId } from "@/libs/routines/http";
import { setRoutineStatus } from "@/libs/routines/repository";
import { routineStatusSchema } from "@/libs/routines/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ routineId: string }> };

// Pauses or resumes a routine. Pausing only stops it from being offered for practice:
// earlier practice stays, and missed sessions never turn into anything.
export async function POST(req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = parseRoutineId((await params).routineId);
      if (!id.success) return notFound();

      const body = await parseBody(req, routineStatusSchema);
      if ("response" in body) return body.response;
      return privateJson(await setRoutineStatus(supabase, id.data, body.data));
    })
  );
}

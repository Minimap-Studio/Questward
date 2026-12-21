import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound, parseBody, parseRoutineId } from "@/libs/routines/http";
import { updateRoutine } from "@/libs/routines/repository";
import { updateRoutineSchema } from "@/libs/routines/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ routineId: string }> };

// Changes a routine's plan. The body carries the revision the caller read: 409 `stale`
// when it moved, 409 `not_active` when the routine's cycle was replaced.
export async function PUT(req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = parseRoutineId((await params).routineId);
      if (!id.success) return notFound();

      const body = await parseBody(req, updateRoutineSchema);
      if ("response" in body) return body.response;
      return privateJson(await updateRoutine(supabase, id.data, body.data));
    })
  );
}

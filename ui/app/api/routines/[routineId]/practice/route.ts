import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound, parseBody, parseRoutineId } from "@/libs/routines/http";
import { recordPractice } from "@/libs/routines/repository";
import { practiceSchema } from "@/libs/routines/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ routineId: string }> };

// Records one practice, full or minimum version, as a journal entry. 201 the first
// time; a repeat of the same `clientRequestId` returns the first entry with 200. The
// quest, stage and project come from the routine, never from the request. Notes are
// never logged.
export async function POST(req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = parseRoutineId((await params).routineId);
      if (!id.success) return notFound();

      const body = await parseBody(req, practiceSchema);
      if ("response" in body) return body.response;

      const { entry, created } = await recordPractice(supabase, id.data, body.data);
      return privateJson({ entry }, created ? 201 : 200);
    })
  );
}

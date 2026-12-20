import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { body as errorBody, COPY, mapDbError, notFound } from "@/libs/subquests/errors";
import { parseBody, parseIds } from "@/libs/subquests/http";
import { completeSubquest, pendingMilestones } from "@/libs/subquests/repository";
import { completeSubquestSchema } from "@/libs/subquests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string; stageId: string; subquestId: string }> };

// Completing again answers 200 with the stored result and changes nothing.
// With pending milestones and no confirmation it answers 409
// `incomplete_milestones` with the pending list and changes nothing.
export async function POST(req: NextRequest, { params }: Context) {
  return withUser(async (supabase, userId) => {
    const parsed = parseIds(await params);
    if ("response" in parsed) return parsed.response;

    const body = await parseBody(req, completeSubquestSchema);
    if ("response" in body) return body.response;

    const { subquestId, ...ancestry } = parsed.ids;

    try {
      const result = await completeSubquest(supabase, userId, ancestry, subquestId, body.data);
      return result ? privateJson(result) : notFound();
    } catch (e) {
      const mapped = mapDbError(e);
      if (!mapped) throw e;

      if (mapped.body.code === "incomplete_milestones") {
        return privateJson(
          errorBody("incomplete_milestones", COPY.incomplete, {
            pendingMilestones: await pendingMilestones(supabase, userId, subquestId),
          }),
          409
        );
      }
      return privateJson(mapped.body, mapped.status);
    }
  });
}

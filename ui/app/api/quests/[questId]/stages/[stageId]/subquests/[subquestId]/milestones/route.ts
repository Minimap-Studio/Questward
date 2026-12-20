import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound } from "@/libs/subquests/errors";
import { parseBody, parseIds } from "@/libs/subquests/http";
import { addMilestone } from "@/libs/subquests/repository";
import { addMilestoneSchema } from "@/libs/subquests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string; stageId: string; subquestId: string }> };

export async function POST(req: NextRequest, { params }: Context) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const parsed = parseIds(await params);
      if ("response" in parsed) return parsed.response;

      const body = await parseBody(req, addMilestoneSchema);
      if ("response" in body) return body.response;

      const { subquestId, ...ancestry } = parsed.ids;
      const milestone = await addMilestone(supabase, userId, ancestry, subquestId, body.data);
      return milestone ? privateJson({ milestone }, 201) : notFound();
    })
  );
}

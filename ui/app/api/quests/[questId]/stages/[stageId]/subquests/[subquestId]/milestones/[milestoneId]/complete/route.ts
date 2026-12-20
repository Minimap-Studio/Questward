import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound } from "@/libs/subquests/errors";
import { parseBody, parseIds } from "@/libs/subquests/http";
import { completeMilestone } from "@/libs/subquests/repository";
import { completeMilestoneSchema } from "@/libs/subquests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = {
  params: Promise<{ questId: string; stageId: string; subquestId: string; milestoneId: string }>;
};

// Completing a milestone again answers 200 with the first completion, unchanged.
export async function POST(req: NextRequest, { params }: Context) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const parsed = parseIds(await params);
      if ("response" in parsed) return parsed.response;

      const body = await parseBody(req, completeMilestoneSchema);
      if ("response" in body) return body.response;

      const { subquestId, milestoneId, ...ancestry } = parsed.ids;
      const milestone = await completeMilestone(
        supabase,
        userId,
        ancestry,
        subquestId,
        milestoneId,
        body.data
      );
      return milestone ? privateJson({ milestone }) : notFound();
    })
  );
}

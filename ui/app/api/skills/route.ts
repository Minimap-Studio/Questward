import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors } from "@/libs/quests/errors";
import { parseBody } from "@/libs/quests/http";
import { createSkill, listSkills } from "@/libs/quests/repository";
import { createSkillSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return withUser(async (supabase, userId) =>
    privateJson(await listSkills(supabase, userId))
  );
}

// A name the user already has (in any case) returns that skill with 200.
export async function POST(req: NextRequest) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const body = await parseBody(req, createSkillSchema);
      if ("response" in body) return body.response;

      const { skill, created } = await createSkill(supabase, userId, body.data.name);
      return privateJson({ skill }, created ? 201 : 200);
    })
  );
}

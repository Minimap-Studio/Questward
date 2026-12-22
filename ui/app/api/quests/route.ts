import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors } from "@/libs/quests/errors";
import { parseBody } from "@/libs/quests/http";
import { createQuest, listQuests } from "@/libs/quests/repository";
import { createQuestSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  return withUser(async (supabase, userId) =>
    privateJson(await listQuests(supabase, userId))
  );
}

// The owner is the session user. A user id in the body is rejected by the schema.
export async function POST(req: NextRequest) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const body = await parseBody(req, createQuestSchema);
      if ("response" in body) return body.response;

      const { quest } = await createQuest(supabase, userId, body.data);
      return privateJson({ quest }, 201);
    })
  );
}

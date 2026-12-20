import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, COPY } from "@/libs/quests/errors";
import { parseBody } from "@/libs/quests/http";
import { getQuest, saveQuest } from "@/libs/quests/repository";
import { questIdSchema, saveQuestSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string }> };

// Someone else's quest, a missing one and a malformed id all get the same answer.
const notFound = () => privateJson({ error: COPY.notFound }, 404);

export async function GET(_req: NextRequest, { params }: Context) {
  return withUser(async (supabase, userId) => {
    const id = questIdSchema.safeParse((await params).questId);
    if (!id.success) return notFound();

    const found = await getQuest(supabase, userId, id.data);
    return found ? privateJson(found) : notFound();
  });
}

export async function PUT(req: NextRequest, { params }: Context) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const id = questIdSchema.safeParse((await params).questId);
      if (!id.success) return notFound();

      const body = await parseBody(req, saveQuestSchema);
      if ("response" in body) return body.response;

      return privateJson(await saveQuest(supabase, userId, id.data, body.data));
    })
  );
}

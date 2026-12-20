import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { COPY } from "@/libs/quests/errors";
import { getQuestMap } from "@/libs/quests/map";
import { questIdSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string }> };

// Read-only. 401 comes from withUser; someone else's quest and a missing one get
// the same 404. Unlike the editor's route, a malformed id is a 400.
export async function GET(_req: NextRequest, { params }: Context) {
  return withUser(async (supabase, userId) => {
    const id = questIdSchema.safeParse((await params).questId);
    if (!id.success) return privateJson({ error: "Invalid quest id." }, 400);

    const map = await getQuestMap(supabase, userId, id.data);
    return map ? privateJson(map) : privateJson({ error: COPY.notFound }, 404);
  });
}

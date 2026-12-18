import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { getQuest, questIdSchema } from "@/libs/quests";

export const dynamic = "force-dynamic";

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  return withUser(async (supabase, userId) => {
    const id = questIdSchema.safeParse((await params).id);

    if (!id.success) {
      return privateJson({ error: "Invalid quest id" }, 400);
    }

    const quest = await getQuest(supabase, userId, id.data);

    // Same answer for someone else's quest and one that does not exist.
    if (!quest) {
      return privateJson({ error: "Quest not found" }, 404);
    }

    return privateJson({ quest });
  });
}

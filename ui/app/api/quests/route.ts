import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { createQuest, createQuestSchema, listQuests } from "@/libs/quests";

export const dynamic = "force-dynamic";

export async function GET() {
  return withUser(async (supabase, userId) =>
    privateJson({ quests: await listQuests(supabase, userId) })
  );
}

export async function POST(req: NextRequest) {
  return withUser(async (supabase, userId) => {
    let body: unknown;

    try {
      body = await req.json();
    } catch {
      return privateJson({ error: "Invalid JSON" }, 400);
    }

    const parsed = createQuestSchema.safeParse(body);

    if (!parsed.success) {
      return privateJson({ error: parsed.error.issues[0].message }, 400);
    }

    const quest = await createQuest(
      supabase,
      userId,
      // `strict` is off in tsconfig, so zod infers `title` as optional.
      parsed.data.title as string
    );

    return privateJson({ quest }, 201);
  });
}

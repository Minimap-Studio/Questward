import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { answeringDbErrors, notFound } from "@/libs/subquests/errors";
import { parseBody, parseIds } from "@/libs/subquests/http";
import { createSubquest, listSubquests, stageExists } from "@/libs/subquests/repository";
import { createSubquestSchema } from "@/libs/subquests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string; stageId: string }> };

export async function GET(_req: NextRequest, { params }: Context) {
  return withUser(async (supabase, userId) => {
    const parsed = parseIds(await params);
    if ("response" in parsed) return parsed.response;

    if (!(await stageExists(supabase, userId, parsed.ids))) return notFound();
    return privateJson({ subquests: await listSubquests(supabase, userId, parsed.ids) });
  });
}

export async function POST(req: NextRequest, { params }: Context) {
  return withUser((supabase, userId) =>
    answeringDbErrors(async () => {
      const parsed = parseIds(await params);
      if ("response" in parsed) return parsed.response;

      const body = await parseBody(req, createSubquestSchema);
      if ("response" in body) return body.response;

      const created = await createSubquest(supabase, userId, parsed.ids, body.data);
      return created ? privateJson(created, 201) : notFound();
    })
  );
}

import { NextRequest } from "next/server";
import { privateJson, withUser } from "@/libs/private-route";
import { notFound } from "@/libs/subquests/errors";
import { parseIds } from "@/libs/subquests/http";
import { getSubquest } from "@/libs/subquests/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string; stageId: string; subquestId: string }> };

export async function GET(_req: NextRequest, { params }: Context) {
  return withUser(async (supabase, userId) => {
    const parsed = parseIds(await params);
    if ("response" in parsed) return parsed.response;

    const { subquestId, ...ancestry } = parsed.ids;
    const found = await getSubquest(supabase, userId, ancestry, subquestId);
    return found ? privateJson(found) : notFound();
  });
}

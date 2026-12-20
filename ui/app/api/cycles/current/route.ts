import { getCurrentCycle } from "@/libs/cycles/repository";
import { privateJson, withUser } from "@/libs/private-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The signed-in user's current cycle, or `cycle: null`. The user is the session's,
// never one from the request. `reviewReady` only says the review date has come.
export async function GET() {
  return withUser(async (supabase) => privateJson(await getCurrentCycle(supabase)));
}

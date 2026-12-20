import { privateJson, withUser } from "@/libs/private-route";
import { getCommitments } from "@/libs/commitments/repository";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The signed-in user's active projects and the revision to send with the next
// change. The user is the session's, never one from the request.
export async function GET() {
  return withUser(async (supabase) => privateJson(await getCommitments(supabase)));
}

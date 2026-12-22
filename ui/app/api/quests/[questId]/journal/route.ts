import { NextRequest } from "next/server";
import { answeringDbErrors, COPY, errorBody, notFound } from "@/libs/journal/api";
import { historyQuerySchema, listJournalPage } from "@/libs/journal/history";
import { privateJson, withUser } from "@/libs/private-route";
import { fieldErrorsOf, questIdSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ questId: string }> };

// One quest's journal, newest first, `limit` (default 20, at most 50) at a time. The
// quest is checked first, so another user's quest is 404, never an empty list; a
// malformed id is the same 404. `nextCursor` is opaque; a cursor this code did not make
// is a 400. Entry text is never logged.
export async function GET(req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = questIdSchema.safeParse((await params).questId);
      if (!id.success) return notFound();

      const query = historyQuerySchema.safeParse({
        limit: req.nextUrl.searchParams.get("limit") ?? undefined,
        cursor: req.nextUrl.searchParams.get("cursor") ?? undefined,
      });
      if (!query.success) {
        return privateJson(
          errorBody("invalid", COPY.invalid, { fieldErrors: fieldErrorsOf(query.error) }),
          400
        );
      }

      return privateJson(await listJournalPage(supabase, id.data, query.data));
    })
  );
}

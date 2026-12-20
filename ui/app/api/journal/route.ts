import { NextRequest } from "next/server";
import { answeringDbErrors } from "@/libs/journal/errors";
import { createJournalEntry } from "@/libs/journal/repository";
import { createJournalEntrySchema, fieldsOf, MESSAGES } from "@/libs/journal/schema";
import { privateJson, withUser } from "@/libs/private-route";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// The owner is the session user: the table fills owner_id from auth.uid(), and an
// owner or author id in the body is dropped by the schema. The body is never
// logged and workUrl is never fetched.
export async function POST(req: NextRequest) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      let json: unknown;
      try {
        json = await req.json();
      } catch {
        return privateJson({ error: "Invalid JSON" }, 400);
      }

      const parsed = createJournalEntrySchema.safeParse(json);
      if (!parsed.success) {
        return privateJson({ error: MESSAGES.invalid, fields: fieldsOf(parsed.error) }, 400);
      }

      const { entry, created } = await createJournalEntry(supabase, parsed.data);
      return privateJson({ entry }, created ? 201 : 200);
    })
  );
}

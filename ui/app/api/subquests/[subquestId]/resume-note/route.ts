import { NextRequest } from "next/server";
import { answeringDbErrors, notFound, parseBody } from "@/libs/journal/api";
import { changeResumeNote, getResumePoint, resumeNoteSchema } from "@/libs/journal/resume";
import { privateJson, withUser } from "@/libs/private-route";
import { questIdSchema } from "@/libs/quests/schema";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Context = { params: Promise<{ subquestId: string }> };

// The project's current resume note: `{ note, version, updatedAt }`. A project with no
// note yet is version 0. Another user's project, a missing one and a malformed id are
// the same 404.
export async function GET(_req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = questIdSchema.safeParse((await params).subquestId);
      if (!id.success) return notFound();
      return privateJson(await getResumePoint(supabase, id.data));
    })
  );
}

// Replaces the note (a new dated journal entry carries it) or clears it (`note: null`).
// `expectedVersion` is the version the caller read: 409 `stale` when it moved, and
// nothing changes. A blank note is a 400. The note is never logged.
export async function PUT(req: NextRequest, { params }: Context) {
  return withUser((supabase) =>
    answeringDbErrors(async () => {
      const id = questIdSchema.safeParse((await params).subquestId);
      if (!id.success) return notFound();

      const body = await parseBody(req, resumeNoteSchema);
      if ("response" in body) return body.response;
      return privateJson(await changeResumeNote(supabase, id.data, body.data));
    })
  );
}

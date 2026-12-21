// The resume note (B012): where to pick a project up again. One current note per
// subquest, the most recently SAVED change (by version, never by occurred_at). The
// database owns the rules (see supabase/migrations/20261227000000_journal_resume_point.sql);
// these are the request contract and the calls.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/types/database";
import { LIMITS } from "./schema";

type Client = SupabaseClient<Database>;

/** Same limit as B011's resume note. */
export const RESUME_NOTE_MAX = LIMITS.note;

export type ResumePoint = {
  note: string | null;
  /** 0 until a note is first saved. Send it back with the next change. */
  version: number;
  updatedAt: string | null;
};

// Characters Postgres cannot store, counted as it counts them.
const length = (value: string) => Array.from(value).length;
const storable = (value: string) => !/[\u0000\uD800-\uDFFF]/u.test(value);

// Unknown keys, such as a user id, are dropped: the owner is the session user.
// `null` clears the note; a blank string is not a way to clear it.
export const resumeNoteSchema = z.object({
  note: z
    .union([
      z
        .string()
        .trim()
        .min(1, "Write a note, or use Clear.")
        .refine((v) => length(v) <= RESUME_NOTE_MAX, `Use ${RESUME_NOTE_MAX} characters or fewer.`)
        .refine(storable, "Remove characters that cannot be saved."),
      z.null(),
    ])
    .refine((v) => v !== undefined, "Send a note, or null to clear it."),
  expectedVersion: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
});
export type ResumeNoteInput = z.infer<typeof resumeNoteSchema>;

export async function getResumePoint(supabase: Client, subquestId: string): Promise<ResumePoint> {
  const { data, error } = await supabase.rpc("get_resume_point", { p_subquest_id: subquestId });
  if (error) throw error;
  return data as unknown as ResumePoint;
}

/** Replaces the note, or clears it when `note` is null. One database transaction. */
export async function changeResumeNote(
  supabase: Client,
  subquestId: string,
  input: ResumeNoteInput
): Promise<ResumePoint> {
  const { data, error } =
    input.note === null
      ? await supabase.rpc("clear_resume_note", {
          p_subquest_id: subquestId,
          p_expected_version: input.expectedVersion,
        })
      : await supabase.rpc("replace_resume_note", {
          p_subquest_id: subquestId,
          p_note: input.note,
          p_expected_version: input.expectedVersion,
        });
  if (error) throw error;
  return data as unknown as ResumePoint;
}

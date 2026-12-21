// The quest journal (B012): one quest's entries, newest first, in pages. Order is when
// the entry happened, then when it was saved, then its id, all descending, so entries
// with equal timestamps still page without repeats or gaps. The cursor is those three
// values, carried as the text the database produced so microseconds survive: they are
// never turned into a JS Date.
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import type { Database } from "@/types/database";
import type { EntryType, WorkStatus } from "./schema";

type Client = SupabaseClient<Database>;

export const PAGE_SIZE = 20;
export const MAX_PAGE_SIZE = 50;

/** A parent shown by its title. A null title with an id means the parent is missing. */
export type ParentLabel = { id: string; title: string | null };

export type HistoryEntry = {
  id: string;
  entryType: EntryType;
  origin: "manual" | "system";
  occurredAt: string; // UTC, microseconds: 2026-12-20T10:00:00.123456Z
  createdAt: string;
  body: string;
  workUrl: string | null;
  workStatus: WorkStatus | null;
  contribution: string | null;
  result: string | null;
  lesson: string | null;
  resumeNote: string | null;
  stage: ParentLabel | null;
  subquest: ParentLabel | null;
  milestone: ParentLabel | null;
};

export type CursorParts = { occurredAt: string; createdAt: string; id: string };
export type HistoryPage = { entries: HistoryEntry[]; nextCursor: string | null };

const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const toBase64Url = (text: string) =>
  btoa(unescape(encodeURIComponent(text))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromBase64Url = (text: string) =>
  decodeURIComponent(escape(atob(text.replace(/-/g, "+").replace(/_/g, "/"))));

/** An opaque cursor for the page after the one that ended at `parts`. */
export const encodeCursor = (parts: CursorParts) =>
  toBase64Url(JSON.stringify([parts.occurredAt, parts.createdAt, parts.id]));

/** The parts of a cursor this code made, or null for anything else. */
export function decodeCursor(cursor: string): CursorParts | null {
  if (!/^[A-Za-z0-9_-]{1,300}$/.test(cursor)) return null;
  try {
    const value: unknown = JSON.parse(fromBase64Url(cursor));
    if (!Array.isArray(value) || value.length !== 3) return null;
    const [occurredAt, createdAt, id] = value;
    if (
      typeof occurredAt !== "string" ||
      typeof createdAt !== "string" ||
      typeof id !== "string" ||
      !TIMESTAMP.test(occurredAt) ||
      !TIMESTAMP.test(createdAt) ||
      !UUID.test(id)
    ) {
      return null;
    }
    return { occurredAt, createdAt, id };
  } catch {
    return null;
  }
}

/** The query string of the history route. A bad limit or cursor is a 400. */
export const historyQuerySchema = z.object({
  limit: z
    .string()
    .regex(/^\d{1,3}$/, "Use a whole number.")
    .transform(Number)
    .refine((n) => n >= 1 && n <= MAX_PAGE_SIZE, `Use 1 to ${MAX_PAGE_SIZE}.`)
    .optional(),
  cursor: z
    .string()
    .refine((value) => decodeCursor(value) !== null, "This cursor is not valid.")
    .optional(),
});

/** One page of a quest's journal. The database says not found for any quest that is not yours. */
export async function listJournalPage(
  supabase: Client,
  questId: string,
  options: { limit?: number; cursor?: string } = {}
): Promise<HistoryPage> {
  const after = options.cursor ? decodeCursor(options.cursor) : null;
  const { data, error } = await supabase.rpc("list_journal", {
    p_quest_id: questId,
    p_limit: options.limit ?? PAGE_SIZE,
    p_after_occurred: after?.occurredAt ?? null,
    p_after_created: after?.createdAt ?? null,
    p_after_id: after?.id ?? null,
  });
  if (error) throw error;

  const page = data as unknown as { entries: HistoryEntry[]; nextCursor: CursorParts | null };
  return {
    entries: page.entries,
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}

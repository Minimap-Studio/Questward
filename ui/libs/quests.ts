import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/types/database";

export const TITLE_MAX = 200;

export const createQuestSchema = z
  .object({
    title: z
      .string()
      .trim()
      .min(1, "Title is required")
      // Count characters as Postgres does, not UTF-16 units.
      .refine(
        (title) => Array.from(title).length <= TITLE_MAX,
        `Title must be ${TITLE_MAX} characters or fewer`
      )
      // Postgres cannot store these.
      .refine(
        (title) => !/[\u0000\uD800-\uDFFF]/u.test(title),
        "Title contains invalid characters"
      ),
  })
  .strict();

export const questIdSchema = z.string().uuid();

export type Quest = Pick<
  Database["public"]["Tables"]["quests"]["Row"],
  "id" | "title" | "created_at"
>;
export type QuestListResponse = { quests: Quest[] };
export type QuestResponse = { quest: Quest };
export type ErrorResponse = { error: string };

const COLUMNS = "id,title,created_at";

// `userId` must come from `supabase.auth.getUser()`, never from the request.
// RLS enforces ownership too; the filters are a second check.

export async function listQuests(
  supabase: SupabaseClient<Database>,
  userId: string
): Promise<Quest[]> {
  const { data, error } = await supabase
    .from("quests")
    .select(COLUMNS)
    .eq("owner_id", userId)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return data;
}

export async function getQuest(
  supabase: SupabaseClient<Database>,
  userId: string,
  id: string
): Promise<Quest | null> {
  const { data, error } = await supabase
    .from("quests")
    .select(COLUMNS)
    .eq("id", id)
    .eq("owner_id", userId)
    .maybeSingle();

  if (error) throw error;
  return data;
}

export async function createQuest(
  supabase: SupabaseClient<Database>,
  userId: string,
  title: string
): Promise<Quest> {
  const { data, error } = await supabase
    .from("quests")
    .insert({ title, owner_id: userId })
    .select(COLUMNS)
    .single();

  if (error) throw error;
  return data;
}

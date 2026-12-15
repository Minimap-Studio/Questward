import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/libs/supabase/server";
import type { Database } from "@/types/database";

export function privateJson(body: unknown, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
}

// Runs `handler` only for a session that Supabase has verified. Every private
// API route goes through here.
export async function withUser(
  handler: (
    supabase: SupabaseClient<Database>,
    userId: string
  ) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const supabase = await createClient();

    // getUser() asks Supabase; getSession() would trust the cookie.
    const {
      data: { user },
      error,
    } = await supabase.auth.getUser();

    if (error || !user) {
      return privateJson({ error: "Unauthorized" }, 401);
    }

    return await handler(supabase, user.id);
  } catch (e) {
    // Only the code: database messages can quote user content.
    console.error("Private API request failed", e?.code);
    return privateJson({ error: "Something went wrong" }, 500);
  }
}

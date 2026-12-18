import { NextResponse, NextRequest } from "next/server";
import { createClient } from "@/libs/supabase/server";
import { safeNext } from "@/libs/auth/safe-next";
import config from "@/config";

export const dynamic = "force-dynamic";

// This route is called from the magic link. It exchanges the code for a session
// and redirects to `next`. A failed or expired link goes back to sign-in.
export async function GET(req: NextRequest) {
  const requestUrl = new URL(req.url);
  const code = requestUrl.searchParams.get("code");
  const next = safeNext(requestUrl.searchParams.get("next"));

  if (code) {
    try {
      const supabase = await createClient();
      const { error } = await supabase.auth.exchangeCodeForSession(code);

      if (!error) {
        return NextResponse.redirect(requestUrl.origin + next);
      }
    } catch (e) {
      console.error("Sign-in code exchange failed", e?.name);
    }
  }

  const loginUrl = new URL(config.auth.loginUrl, requestUrl.origin);
  loginUrl.searchParams.set("error", "link");
  loginUrl.searchParams.set("next", next);

  return NextResponse.redirect(loginUrl);
}

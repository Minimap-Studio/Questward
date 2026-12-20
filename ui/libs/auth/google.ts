import { safeNext } from "@/libs/auth/safe-next";

// The same callback as the magic link, with `provider` so a failure can say
// which sign-in it was. Accounts are invite-only: Supabase has sign-ups
// disabled, so a Google account nobody invited is refused there.
export function googleSignInRequest(
  origin: string,
  next: string | null | undefined
) {
  return {
    provider: "google" as const,
    options: {
      redirectTo: `${origin}/api/auth/callback?next=${encodeURIComponent(
        safeNext(next)
      )}&provider=google`,
    },
  };
}

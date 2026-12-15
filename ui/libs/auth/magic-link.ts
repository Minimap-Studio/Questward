import { safeNext } from "@/libs/auth/safe-next";

export function magicLinkRequest(
  email: string,
  origin: string,
  next: string | null | undefined
) {
  return {
    email,
    options: {
      // Accounts are invite-only: signing in never creates one.
      shouldCreateUser: false,
      emailRedirectTo: `${origin}/api/auth/callback?next=${encodeURIComponent(
        safeNext(next)
      )}`,
    },
  };
}

// Supabase's answer for an address with no account. The sign-in page reports it
// as success so it does not reveal who has an account.
export function isUnknownUserError(error: {
  code?: string;
  message?: string;
}): boolean {
  return (
    error.code === "otp_disabled" ||
    error.message === "Signups not allowed for otp"
  );
}

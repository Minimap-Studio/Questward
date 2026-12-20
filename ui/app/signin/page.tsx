"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { createClient } from "@/libs/supabase/client";
import { googleSignInRequest } from "@/libs/auth/google";
import { isUnknownUserError, magicLinkRequest } from "@/libs/auth/magic-link";
import toast from "react-hot-toast";
import config from "@/config";

// Sign-in by Google or by email magic link. Accounts are invite-only, so there is
// no sign-up. Both land on /api/auth/callback where the code exchange happens
// (see app/api/auth/callback/route.ts).
function SignInForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isDisabled, setIsDisabled] = useState<boolean>(false);
  const [isGoogleLoading, setIsGoogleLoading] = useState<boolean>(false);
  const isBusy = isLoading || isGoogleLoading;

  const handleGoogle = async () => {
    setIsGoogleLoading(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOAuth(
        googleSignInRequest(window.location.origin, searchParams.get("next"))
      );

      // On success the browser is already on its way to Google.
      if (error) throw error;
    } catch {
      toast.error("Could not start Google sign-in. Please try again.");
      setIsGoogleLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const supabase = createClient();
      const { error } = await supabase.auth.signInWithOtp(
        magicLinkRequest(
          email,
          window.location.origin,
          searchParams.get("next")
        )
      );

      if (error && !isUnknownUserError(error)) throw error;

      toast.success("Check your emails!");
      setIsDisabled(true);
    } catch {
      toast.error("Could not send the magic link. Please try again.");
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="space-y-8 max-w-xl mx-auto">
      {isDisabled ? (
        <div role="status" className="alert alert-success">
          Check your emails!
        </div>
      ) : (
        searchParams.get("error") && (
          <div role="alert" className="alert alert-error">
            {searchParams.get("error") === "google"
              ? "That Google sign-in did not work. Use the Google account you were invited with, or request a magic link."
              : "That sign-in link did not work or has expired. Request a new one."}
          </div>
        )
      )}

      <button
        type="button"
        className="btn btn-block"
        onClick={handleGoogle}
        disabled={isBusy}
      >
        {isGoogleLoading ? (
          <span className="loading loading-spinner loading-xs"></span>
        ) : (
          <svg
            xmlns="http://www.w3.org/2000/svg"
            className="w-6 h-6"
            viewBox="0 0 48 48"
            aria-hidden="true"
          >
            <path
              fill="#FFC107"
              d="M43.611 20.083H42V20H24v8h11.303c-1.649 4.657-6.08 8-11.303 8-6.627 0-12-5.373-12-12s5.373-12 12-12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 12.955 4 4 12.955 4 24s8.955 20 20 20 20-8.955 20-20c0-1.341-.138-2.65-.389-3.917z"
            />
            <path
              fill="#FF3D00"
              d="m6.306 14.691 6.571 4.819C14.655 15.108 18.961 12 24 12c3.059 0 5.842 1.154 7.961 3.039l5.657-5.657C34.046 6.053 29.268 4 24 4 16.318 4 9.656 8.337 6.306 14.691z"
            />
            <path
              fill="#4CAF50"
              d="M24 44c5.166 0 9.86-1.977 13.409-5.192l-6.19-5.238A11.91 11.91 0 0 1 24 36c-5.202 0-9.619-3.317-11.283-7.946l-6.522 5.025C9.505 39.556 16.227 44 24 44z"
            />
            <path
              fill="#1976D2"
              d="M43.611 20.083H42V20H24v8h11.303a12.04 12.04 0 0 1-4.087 5.571l.003-.002 6.19 5.238C36.971 39.205 44 34 44 24c0-1.341-.138-2.65-.389-3.917z"
            />
          </svg>
        )}
        Sign in with Google
      </button>

      <div className="divider text-xs text-base-content/50 font-medium">OR</div>

      <form className="form-control w-full space-y-4" onSubmit={handleSubmit}>
        <input
          required
          type="email"
          aria-label="Email address"
          value={email}
          autoComplete="email"
          placeholder="tom@cruise.com"
          className="input input-bordered w-full placeholder:opacity-60"
          onChange={(e) => setEmail(e.target.value)}
        />

        <button
          className="btn btn-primary btn-block"
          disabled={isBusy || isDisabled}
          type="submit"
        >
          {isLoading && (
            <span className="loading loading-spinner loading-xs"></span>
          )}
          Send Magic Link
        </button>
      </form>
    </div>
  );
}

export default function Login() {
  return (
    <main className="p-8 md:p-24" data-theme={config.colors.theme}>
      <div className="text-center mb-4">
        <Link href="/" className="btn btn-ghost btn-sm">
          <svg
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 20 20"
            fill="currentColor"
            className="w-5 h-5"
          >
            <path
              fillRule="evenodd"
              d="M15 10a.75.75 0 01-.75.75H7.612l2.158 1.96a.75.75 0 11-1.04 1.08l-3.5-3.25a.75.75 0 010-1.08l3.5-3.25a.75.75 0 111.04 1.08L7.612 9.25h6.638A.75.75 0 0115 10z"
              clipRule="evenodd"
            />
          </svg>
          Home
        </Link>
      </div>
      <h1 className="text-3xl md:text-4xl font-extrabold tracking-tight text-center mb-12">
        Sign-in to {config.appName}{" "}
      </h1>

      <Suspense>
        <SignInForm />
      </Suspense>
    </main>
  );
}

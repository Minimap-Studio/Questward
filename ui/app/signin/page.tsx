"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { FormEvent, Suspense, useState } from "react";
import { createClient } from "@/libs/supabase/client";
import { isUnknownUserError, magicLinkRequest } from "@/libs/auth/magic-link";
import toast from "react-hot-toast";
import config from "@/config";

// Sign-in by email magic link. Accounts are invite-only, so there is no sign-up.
// The link lands on /api/auth/callback where the code exchange happens (see app/api/auth/callback/route.ts).
function SignInForm() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState<string>("");
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [isDisabled, setIsDisabled] = useState<boolean>(false);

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
            That sign-in link did not work or has expired. Request a new one.
          </div>
        )
      )}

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
          disabled={isLoading || isDisabled}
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

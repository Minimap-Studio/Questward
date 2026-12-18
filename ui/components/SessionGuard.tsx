"use client";

import { useEffect } from "react";
import { createClient } from "@/libs/supabase/client";
import { signInPath } from "@/libs/auth/safe-next";
import { sessionDecision } from "@/libs/auth/session-decision";

// Stops an open private page from keeping one user's content after the session
// ends or changes, e.g. in another tab or through the Back button.
const SessionGuard = ({ userId }: { userId: string }): null => {
  useEffect(() => {
    const supabase = createClient();
    let timer: ReturnType<typeof setTimeout>;

    const apply = (currentUserId: string | null | undefined) => {
      const decision = sessionDecision(userId, currentUserId);

      if (decision === "reload") {
        window.location.reload();
      } else if (decision === "signin") {
        const { pathname, search } = window.location;
        window.location.replace(signInPath(pathname + search));
      } else {
        document.documentElement.style.visibility = "";
      }
    };

    const check = async () => {
      const { data, error } = await supabase.auth.getSession();

      // A failed refresh (e.g. offline) does not mean the user signed out.
      if (error) {
        document.documentElement.style.visibility = "";
        return;
      }

      apply(data.session?.user.id);
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (session || event === "SIGNED_OUT") {
        apply(session?.user.id);
      } else {
        // Supabase deadlocks if its client is called inside this callback.
        timer = setTimeout(check, 0);
      }
    });

    const handleVisibility = () => {
      if (document.visibilityState === "visible") check();
    };

    const handlePageShow = (event: PageTransitionEvent) => {
      // A page restored from the back/forward cache still shows old content.
      if (event.persisted) document.documentElement.style.visibility = "hidden";
      check();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pageshow", handlePageShow);

    return () => {
      clearTimeout(timer);
      subscription.unsubscribe();
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pageshow", handlePageShow);
    };
  }, [userId]);

  return null;
};

export default SessionGuard;

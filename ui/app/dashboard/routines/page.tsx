import Link from "next/link";
import { redirect } from "next/navigation";
import ButtonAccount from "@/components/ButtonAccount";
import RoutinesScreen from "@/components/routines/RoutinesScreen";
import config from "@/config";
import { createClient } from "@/libs/supabase/server";

export const dynamic = "force-dynamic";

// Private: the dashboard layout checks the session, and so does the page, because
// layouts and pages render in parallel.
export default async function RoutinesPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(config.auth.loginUrl);

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <Link className="link block" href="/dashboard">
          Back to the dashboard
        </Link>
        <h1 className="text-3xl md:text-4xl font-extrabold">Your routines</h1>
        <RoutinesScreen />
      </section>
    </main>
  );
}

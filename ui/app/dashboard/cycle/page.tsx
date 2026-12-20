import Link from "next/link";
import { redirect } from "next/navigation";
import ButtonAccount from "@/components/ButtonAccount";
import CycleScreen from "@/components/cycles/CycleScreen";
import config from "@/config";
import { createClient } from "@/libs/supabase/server";

export const dynamic = "force-dynamic";

// Private: the dashboard layout checks the session, and so does the page, because
// layouts and pages render in parallel.
export default async function CyclePage() {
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
        <h1 className="text-3xl md:text-4xl font-extrabold">Your cycle</h1>
        <CycleScreen />
      </section>
    </main>
  );
}

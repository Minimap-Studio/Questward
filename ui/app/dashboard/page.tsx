import { redirect } from "next/navigation";
import Link from "next/link";
import ButtonAccount from "@/components/ButtonAccount";
import { createClient } from "@/libs/supabase/server";
import config from "@/config";

export const dynamic = "force-dynamic";

// This is a private page: It's protected by the layout.js component which ensures the user is authenticated.
// It's a server compoment which means you can fetch data (like the user profile) before the page is rendered.
// See https://shipfa.st/docs/tutorials/private-page
export default async function Dashboard() {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Layouts and pages render in parallel, so the page checks too.
  if (!user) {
    redirect(config.auth.loginUrl);
  }

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-xl mx-auto space-y-8">
        <ButtonAccount />
        <h1 className="text-3xl md:text-4xl font-extrabold">Dashboard</h1>
        <div className="flex flex-wrap gap-2">
          <Link className="btn btn-primary" href="/dashboard/quests">
            Your quests
          </Link>
          <Link className="btn" href="/dashboard/cycle">
            Your cycle
          </Link>
          <Link className="btn" href="/dashboard/routines">
            Your routines
          </Link>
          <Link className="btn" href="/dashboard/journal">
            Journal
          </Link>
        </div>
      </section>
    </main>
  );
}

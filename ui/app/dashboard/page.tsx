import { redirect } from "next/navigation";
import ButtonAccount from "@/components/ButtonAccount";
import QuestForm from "@/components/QuestForm";
import { createClient } from "@/libs/supabase/server";
import { listQuests, Quest } from "@/libs/quests";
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

  let quests: Quest[];

  try {
    quests = await listQuests(supabase, user.id);
  } catch (e) {
    console.error("Could not load quests", e?.code);
    throw new Error("Could not load quests");
  }

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-xl mx-auto space-y-8">
        <ButtonAccount />
        <h1 className="text-3xl md:text-4xl font-extrabold">Quests</h1>
        <QuestForm />
        {quests.length === 0 ? (
          <p className="opacity-60">No quests yet</p>
        ) : (
          <ul className="space-y-2">
            {quests.map((quest) => (
              <li
                key={quest.id}
                className="rounded-box bg-base-200 px-4 py-3 break-words"
              >
                {quest.title}
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

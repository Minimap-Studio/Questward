import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ButtonAccount from "@/components/ButtonAccount";
import QuestMap from "@/components/QuestMap";
import config from "@/config";
import { getQuestMap, type QuestMap as QuestMapData } from "@/libs/quests/map";
import { questIdSchema } from "@/libs/quests/schema";
import { createClient } from "@/libs/supabase/server";

export const dynamic = "force-dynamic";

export default async function QuestMapPage({
  params,
}: {
  params: Promise<{ questId: string }>;
}) {
  const id = questIdSchema.safeParse((await params).questId);
  if (!id.success) notFound();

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Layouts and pages render in parallel, so the page checks too.
  if (!user) redirect(config.auth.loginUrl);

  // A load failure shows "Couldn't load this map." with a retry, not an error page.
  let map: QuestMapData | null = null;
  let failed = false;
  try {
    map = await getQuestMap(supabase, user.id, id.data);
  } catch (e) {
    failed = true;
    // Only the code: database messages can quote user content.
    console.error("Could not load the quest map", (e as { code?: string })?.code);
  }
  // Missing and another user's quest look the same.
  if (!map && !failed) notFound();

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-5xl mx-auto space-y-8">
        <ButtonAccount />
        <Link className="link block" href="/dashboard/quests">
          Back to your quests
        </Link>
        <QuestMap questId={id.data} initial={map} />
      </section>
    </main>
  );
}

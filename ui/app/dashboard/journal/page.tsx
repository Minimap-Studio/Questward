import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import ButtonAccount from "@/components/ButtonAccount";
import JournalCaptureForm, { type CaptureQuest } from "@/components/JournalCaptureForm";
import JournalEntryList from "@/components/JournalEntryList";
import config from "@/config";
import { listRecentEntries } from "@/libs/journal/repository";
import { createClient } from "@/libs/supabase/server";

export const dynamic = "force-dynamic";

const PARAMS = ["questId", "stageId", "subquestId", "milestoneId"] as const;
type SearchParams = Record<string, string | string[] | undefined>;

export default async function JournalPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  // Layouts and pages render in parallel, so the page checks too.
  if (!user) redirect(config.auth.loginUrl);

  const query = await searchParams;

  // Row-level security scopes these to the user; the owner filter says so too.
  const [quests, stages, subquests, milestones, entries] = await Promise.all([
    supabase.from("quests").select("id,title").eq("owner_id", user.id).order("title"),
    supabase
      .from("quest_stages")
      .select("id,quest_id,title")
      .eq("owner_id", user.id)
      .order("position"),
    supabase.from("subquests").select("id,quest_id,stage_id,title").eq("owner_id", user.id).order("title"),
    supabase
      .from("milestones")
      .select("id,subquest_id,title")
      .eq("owner_id", user.id)
      .order("position"),
    listRecentEntries(supabase, user.id, 20),
  ]);
  for (const result of [quests, stages, subquests, milestones]) {
    if (result.error) throw new Error("Could not load your quests");
  }

  const subquestQuest = new Map((subquests.data ?? []).map((s) => [s.id, s.quest_id]));
  const tree: CaptureQuest[] = (quests.data ?? []).map((q) => ({
    id: q.id,
    title: q.title,
    stages: (stages.data ?? [])
      .filter((s) => s.quest_id === q.id)
      .map((s) => ({ id: s.id, title: s.title })),
    subquests: (subquests.data ?? [])
      .filter((s) => s.quest_id === q.id)
      .map((s) => ({ id: s.id, stageId: s.stage_id, title: s.title })),
    milestones: (milestones.data ?? [])
      .filter((m) => subquestQuest.get(m.subquest_id) === q.id)
      .map((m) => ({ id: m.id, subquestId: m.subquest_id, title: m.title })),
  }));

  // Preselection is ids only. An id that is unknown, not the user's, or not under
  // the chosen quest is a 404; nothing from the query string is shown as text.
  const given: Partial<Record<(typeof PARAMS)[number], string>> = {};
  for (const key of PARAMS) {
    const value = query[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") notFound();
    given[key] = value;
  }
  if (Object.keys(given).length > 0) {
    const quest = tree.find((q) => q.id === given.questId);
    if (
      !quest ||
      (given.stageId && !quest.stages.some((s) => s.id === given.stageId)) ||
      (given.subquestId && !quest.subquests.some((s) => s.id === given.subquestId)) ||
      (given.milestoneId && !quest.milestones.some((m) => m.id === given.milestoneId))
    ) {
      notFound();
    }
  }

  const questTitles = Object.fromEntries(tree.map((q) => [q.id, q.title]));

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <h1 className="text-3xl md:text-4xl font-extrabold">Journal</h1>
        <JournalCaptureForm quests={tree} preselection={given} />
        <div className="space-y-4">
          <h2 className="text-2xl font-bold">Recent entries</h2>
          <JournalEntryList entries={entries} questTitles={questTitles} />
        </div>
        <Link className="link block" href="/dashboard">
          Back to the dashboard
        </Link>
      </section>
    </main>
  );
}

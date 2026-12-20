import Link from "next/link";
import ButtonAccount from "@/components/ButtonAccount";
import QuestEditor from "@/components/quests/QuestEditor";

export default async function EditQuest({
  params,
}: {
  params: Promise<{ questId: string }>;
}) {
  const { questId } = await params;

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <Link className="link block" href="/dashboard/quests">
          Back to your quests
        </Link>
        <Link className="link block" href={`/dashboard/quests/${questId}/map`}>
          View the progression map
        </Link>
        <h1 className="text-3xl md:text-4xl font-extrabold">Edit quest</h1>
        <QuestEditor questId={questId} />
      </section>
    </main>
  );
}

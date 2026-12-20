import Link from "next/link";
import ButtonAccount from "@/components/ButtonAccount";
import StageSubquests from "@/components/subquests/StageSubquests";

export default async function StagePage({
  params,
}: {
  params: Promise<{ questId: string; stageId: string }>;
}) {
  const { questId, stageId } = await params;

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <Link className="link block" href={`/dashboard/quests/${questId}`}>
          Back to the quest
        </Link>
        <StageSubquests questId={questId} stageId={stageId} />
      </section>
    </main>
  );
}

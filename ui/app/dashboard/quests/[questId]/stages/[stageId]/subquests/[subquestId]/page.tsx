import ButtonAccount from "@/components/ButtonAccount";
import SubquestView from "@/components/subquests/SubquestView";

export default async function SubquestPage({
  params,
}: {
  params: Promise<{ questId: string; stageId: string; subquestId: string }>;
}) {
  const { questId, stageId, subquestId } = await params;

  return (
    <main className="min-h-screen p-8 pb-24">
      <section className="max-w-2xl mx-auto space-y-8">
        <ButtonAccount />
        <SubquestView questId={questId} stageId={stageId} subquestId={subquestId} />
      </section>
    </main>
  );
}
